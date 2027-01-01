// Transcripts from files: choose some, check them one after the other, save.
import { useCallback, useEffect, useId, useState } from "react";
import { MAX_CALL_FILE } from "../../core/api/calls.ts";
import type { Returns } from "../../core/contract.ts";
import { ApiFailure, call, checkFields } from "../api.ts";
import { Field, Form } from "../form.tsx";
import { bytes, plural } from "../format.ts";
import { Button, Dialog, ErrorNote, Skeleton } from "../parts.tsx";
import { useAction } from "../use.ts";
import { CompanyPick, type Company } from "./company.tsx";

type Preview = Returns<"previewCall">;
type Read = { name: string; content: string; preview: Preview };
type Done = { saved: number; already: number; skipped: number; asks: number };

async function base64(file: File): Promise<string> {
  if (file.size > MAX_CALL_FILE) throw new ApiFailure("call_file_large", "This file is too large for one transcript.", `Choose a file of ${bytes(MAX_CALL_FILE)} or less. A recording with sound or pictures can't be read, only its text.`);
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(new ApiFailure("file_gone", "Your browser couldn't read this file.", "Check that it's still there, then choose it again."));
    reader.readAsDataURL(file);
  });
}

export function UploadDialog({ onSaved, onClose }: { onSaved: () => Promise<unknown>; onClose: () => void }) {
  const [files, setFiles] = useState<File[]>([]);
  const [at, setAt] = useState<number | null>(null);
  const [done, setDone] = useState<Done>({ saved: 0, already: 0, skipped: 0, asks: 0 });
  const add = (more: Partial<Done>) => {
    setDone((old) => ({ saved: old.saved + (more.saved ?? 0), already: old.already + (more.already ?? 0), skipped: old.skipped + (more.skipped ?? 0), asks: old.asks + (more.asks ?? 0) }));
    setAt((old) => old! + 1);
  };
  const file = at === null ? undefined : files[at];
  return (
    <Dialog title={file ? (files.length > 1 ? `Check file ${at! + 1} of ${files.length}` : "Check the transcript") : at === null ? "Upload transcripts" : "All done"} onClose={onClose}>
      <div className="wide">
        {at === null ? <Pick files={files} setFiles={setFiles} onGo={() => setAt(0)} onClose={onClose} />
          : file ? <One key={at} file={file} last={at === files.length - 1} onSaved={async (more) => { await onSaved(); add(more); }} onSkip={() => add({ skipped: 1 })} />
            : <Finished done={done} onClose={onClose} />}
      </div>
    </Dialog>
  );
}

function Pick({ files, setFiles, onGo, onClose }: { files: File[]; setFiles: (files: File[]) => void; onGo: () => void; onClose: () => void }) {
  const [over, setOver] = useState(false);
  const id = useId();
  return (
    <Form submit="Continue" busyLabel="Reading…" onCancel={onClose} onSubmit={async () => {
      if (files.length === 0) throw new ApiFailure("no_file", "No file is chosen yet.", "Choose one or more transcripts, then continue.");
      onGo();
    }}>
      <div className={over ? "drop over" : "drop"} onDragOver={(event) => { event.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        setFiles([...event.dataTransfer.files]);
      }}>
        <label htmlFor={id}>Transcripts to upload</label>
        <input id={id} type="file" multiple accept=".txt,.vtt,.srt,.sbv,.docx" aria-describedby={`${id}-hint`} onChange={(event) => setFiles([...(event.target.files ?? [])])} />
        <p id={`${id}-hint`} className="hint">Choose them, or drop them here. One call in each file: .txt, .vtt, .srt, .sbv or .docx, with the speakers' names.</p>
        {files.length > 0 && <p role="status">Ready: <strong>{files.length === 1 ? files[0]!.name : plural(files.length, "file")}</strong></p>}
      </div>
      <p>You see each one before it is saved.</p>
    </Form>
  );
}

/** One file: read, checked by a person, saved. */
function One({ file, last, onSaved, onSkip }: { file: File; last: boolean; onSaved: (more: Partial<Done>) => Promise<void>; onSkip: () => void }) {
  const [read, setRead] = useState<Read | null>(null);
  const { busy, failure, run } = useAction();
  const start = useCallback(() => void run(async () => {
    const content = await base64(file);
    setRead({ name: file.name, content, preview: await call("previewCall", { body: { name: file.name, content } }) });
  }), [run, file]);
  useEffect(start, [start]);
  const skip = last ? "Leave it out" : "Skip this file";
  if (read?.preview.already) {
    return (
      <div className="stack">
        <p><strong>{file.name}</strong></p>
        <p>This transcript is here already, so there is nothing to save.</p>
        <div className="actions"><Button kind="main" onClick={() => void onSaved({ already: 1 })}>{last ? "Finish" : "Next file"}</Button></div>
      </div>
    );
  }
  if (read) return <Check read={read} skip={skip} onSkip={onSkip} onSaved={onSaved} />;
  if (!failure || busy) return <Skeleton name={file.name} rows={5} />;
  return (
    <div className="stack">
      <p><strong>{file.name}</strong></p>
      <ErrorNote failure={failure} retry={start} busy={busy} />
      <div className="actions"><Button onClick={onSkip}>{skip}</Button></div>
    </div>
  );
}

function Check({ read: { name, content, preview }, skip, onSkip, onSaved }: { read: Read; skip: string; onSkip: () => void; onSaved: (more: Partial<Done>) => Promise<void> }) {
  // One likely company is picked, and the person sees it. With two, they choose.
  const [company, setCompany] = useState<Company | null | undefined>(preview.companies.length === 1 ? preview.companies[0] : undefined);
  const [customers, setCustomers] = useState(() => new Set(preview.speakers.filter((one) => one.customer).map((one) => one.name)));
  const id = useId();
  return (
    <Form submit="Save this call" busyLabel="Saving…" onSubmit={async (read) => {
      if (!read("day")) throw checkFields({ day: "Pick the day of the call." });
      if (company === undefined) throw new ApiFailure("no_company", "No company is picked yet.", "Pick the company, or say that it's none of them.");
      if (customers.size === 0) throw new ApiFailure("no_customer", "No customer is picked yet.", "Tick at least one speaker who is a customer. Without one, there is nothing to learn from the call.");
      const saved = await call("saveCall", { body: { name, content, title: read("title"), day: read("day"), companyId: company?.id ?? null, customers: [...customers] } });
      await onSaved(saved.added ? { saved: 1, asks: saved.asks ? 1 : 0 } : { already: 1 });
    }}>
      <p className="muted">{name} · {plural(preview.lines, "line")}{preview.minutes !== null && ` · ${plural(preview.minutes, "minute")}`}</p>
      <Field name="title" label="Title" defaultValue={preview.title} maxLength={200} autoComplete="off" />
      <Field name="day" type="date" label="Day of the call" defaultValue={preview.day ?? ""} hint={preview.day ? "This is the date in the file. Check that it's right." : "The file doesn't say it."} />
      <CompanyPick likely={preview.companies} value={company} onChange={setCompany} />
      <fieldset className="field">
        <legend>Who are the customers?</legend>
        <p className="hint">Only their words are counted and quoted.</p>
        {preview.speakers.map((one, i) => (
          <div key={one.name} className="choice">
            <label className="check"><input type="checkbox" checked={customers.has(one.name)} aria-describedby={`${id}-${i}`} onChange={(event) => setCustomers((old) => { const next = new Set(old); if (event.target.checked) next.add(one.name); else next.delete(one.name); return next; })} />{one.name}</label>
            <p id={`${id}-${i}`} className="hint">{plural(one.lines, "line")}. First: “{one.example}”</p>
          </div>
        ))}
      </fieldset>
      <div className="actions"><Button kind="quiet" onClick={onSkip}>{skip}</Button></div>
    </Form>
  );
}

function Finished({ done, onClose }: { done: Done; onClose: () => void }) {
  return (
    <div className="stack">
      <ul role="status">
        <li>{done.saved === 0 ? "No new call was saved." : `${plural(done.saved, "call")} saved.`}</li>
        {done.already > 0 && <li>{plural(done.already, "file")} {done.already === 1 ? "was" : "were"} here already.</li>}
        {done.skipped > 0 && <li>{plural(done.skipped, "file")} left out.</li>}
      </ul>
      {done.asks > 0 && <p>For {plural(done.asks, "call")}, more than one deal fits. You find {done.asks === 1 ? "it" : "them"} under “Which deal was this about?”.</p>}
      <div className="actions"><Button kind="main" onClick={onClose}>Close</Button></div>
    </div>
  );
}

