// Choosing a file from this computer. Three pages of a campaign ask for one.
import { useId, useState, type ReactNode } from "react";
import { ApiFailure } from "../../web/api.ts";
import { Form } from "../../web/form.tsx";
import { bytes } from "../../web/format.ts";

export function FileForm({ label, hint, submit, busyLabel, children, onFile }: { label: string; hint: ReactNode; submit: string; busyLabel: string; /** More to answer, above the file. */ children?: ReactNode; onFile: (file: File, read: (name: string) => string) => Promise<void> }) {
  const [file, setFile] = useState<File | null>(null);
  const [over, setOver] = useState(false);
  const id = useId();
  return (
    <Form plain submit={submit} busyLabel={busyLabel} onSubmit={async (read, form) => {
      if (!file) throw new ApiFailure("no_file", "No file is chosen yet.", "Choose a file that ends in .csv, then try again.");
      await onFile(file, read);
      form.reset();
      setFile(null);
    }}>
      {children}
      <div className={over ? "drop over" : "drop"} onDragOver={(event) => { event.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(event) => { event.preventDefault(); setOver(false); setFile(event.dataTransfer.files[0] ?? null); }}>
        <label htmlFor={id}>{label}</label>
        <input id={id} type="file" accept=".csv,text/csv" aria-describedby={`${id}-hint`} onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
        <p id={`${id}-hint`} className="hint">{hint}</p>
        {file && <p role="status">Ready: <strong>{file.name}</strong>, {bytes(file.size)}</p>}
      </div>
    </Form>
  );
}
