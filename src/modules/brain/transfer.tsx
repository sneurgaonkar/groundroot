import { useState } from "react";
import type { Returns } from "../../core/contract.ts";
import { ApiFailure, call, checkFields } from "../../web/api.ts";
import { Field, Form, SelectField } from "../../web/form.tsx";
import { plural } from "../../web/format.ts";
import { Button, Dialog, LateNote, Tag } from "../../web/parts.tsx";
import { Details, useBrain } from "./shared.tsx";
import { nameOf, TYPES } from "./words.ts";

type Preview = Returns<"previewImport">;
const BRING = [{ value: "draft", label: "Bring in as a draft" }, { value: "approved", label: "Bring in and approve" }, { value: "leave", label: "Leave out" }];
const BRING_DOCUMENT = [{ value: "draft", label: "Bring in" }, { value: "leave", label: "Leave out" }];

export function ImportFiles({ onClose }: { onClose: () => void }) {
  const [preview, setPreview] = useState<Preview | null>(null);
  return (
    <Dialog title="Import files" onClose={onClose}>
      {preview ? <Choose preview={preview} back={() => setPreview(null)} onClose={onClose} /> : (
        <Form submit="Look at it first" busyLabel="Reading…" onCancel={onClose} onSubmit={async (_, form) => {
          const file = form.querySelector<HTMLInputElement>("input[type=file]")!.files![0];
          if (!file) throw checkFields({ file: "Choose a file first." });
          if (file.size > 10_000_000) throw checkFields({ file: "Choose a file of 10 MB or less." });
          setPreview(await call("previewImport", { file }));
        }}>
          <p>Choose a .zip that came from “Export”, or one .md file in the same form. You see what would change before anything is saved.</p>
          <Field name="file" type="file" label="File" accept=".zip,.md,application/zip,text/markdown" />
        </Form>
      )}
    </Dialog>
  );
}

function Choose({ preview, back, onClose }: { preview: Preview; back: () => void; onClose: () => void }) {
  const { done } = useBrain();
  const [start, setStart] = useState("draft");
  const facts = preview.facts.flatMap((item) => (item.file && (item.state === "new" || item.state === "changed") ? [{ ...item, file: item.file }] : []));
  const documents = preview.documents.flatMap((item) => (item.file && (item.state === "new" || item.state === "changed") ? [{ ...item, file: item.file }] : []));
  const all = [...preview.facts, ...preview.documents];
  const refused = all.filter((item) => item.state === "refused");
  const same = all.filter((item) => item.state === "same").length;
  const asking = facts.filter((item) => item.asksApproval).length;
  const tag = (state: string) => <Tag tone={state === "changed" ? "warn" : "good"}>{state === "changed" ? "Changed" : "New"}</Tag>;
  const save = async (read: (name: string) => string) => {
    const chosen = {
      facts: facts.flatMap((item, i) => (read(`fact-${i}`) === "leave" ? [] : [{ ...item.file, seen: item.seen, approve: read(`fact-${i}`) === "approved" }])),
      documents: documents.flatMap((item, i) => (read(`document-${i}`) === "leave" ? [] : [{ ...item.file, seen: item.seen }])),
    };
    if (chosen.facts.length + chosen.documents.length === 0) throw new ApiFailure("import_nothing", "Everything is left out, so there is nothing to import.", "Bring in at least one, or cancel.");
    if (chosen.facts.length > 1000 || chosen.documents.length > 200) throw new ApiFailure("import_many", "That is too much for one import.", "Bring in up to 1,000 facts and 200 documents at a time. Split the files into two .zip files.");
    const saved = await call("importBrain", { body: chosen });
    await done(`Imported ${plural(saved.facts, "fact")} (${saved.approved} approved) and ${plural(saved.documents, "document")}.`);
    onClose();
  };
  const summary = (
    <>
      {same > 0 && <p className="muted">{plural(same, "file")} {same === 1 ? "is" : "are"} the same as what is here, so nothing happens to {same === 1 ? "it" : "them"}.</p>}
      {refused.length > 0 && (
        <LateNote title={`${plural(refused.length, "file")} can't be read`}>
          {refused.slice(0, 50).map((item, i) => <span key={i} className="refused"><code>{item.path}</code> {item.note}</span>)}
          {refused.length > 50 && <span className="refused">And {refused.length - 50} more.</span>}
        </LateNote>
      )}
    </>
  );
  if (facts.length + documents.length === 0) {
    return <div className="stack"><p><strong>There is nothing to bring in.</strong></p>{summary}<div className="actions"><Button onClick={back}>Choose another file</Button><Button onClick={onClose}>Close</Button></div></div>;
  }
  return (
    <div className="wide">
      <Form submit="Import" busyLabel="Importing…" onSubmit={save} onCancel={onClose}>
        {summary}
        {asking > 0 && (
          <div className="fixed">
            <strong>{asking === 1 ? "1 fact says it was approved." : `${asking} facts say they were approved.`}</strong>
            <span>A file can't approve anything. You can, once you have read them.</span>
            <div><Button onClick={() => setStart(start === "draft" ? "approved" : "draft")}>{start === "draft" ? "Set them to “approve”" : "Set them back to drafts"}</Button></div>
          </div>
        )}
        <ul className="fact-list">
          {facts.map((item, i) => (
            <li key={item.path} className="fact">
              <h3><span className="muted">{TYPES[item.file.type].title}: </span>{nameOf(item.file.key)}</h3>
              {tag(item.state)}
              <p className="says">{item.file.statement}</p>
              <Details of={item.file.key} value={item.file.value} />
              {item.now !== null && <div className="now"><p className="muted">Here it says now</p><p>{item.now}</p></div>}
              {item.note && <p className="muted">{item.note}</p>}
              <SelectField key={start} name={`fact-${i}`} label={`What to do with ${nameOf(item.file.key)}`} options={BRING} value={item.asksApproval ? start : "draft"} />
            </li>
          ))}
          {documents.map((item, i) => (
            <li key={item.path} className="fact">
              <h3>{item.file.title}</h3>
              {tag(item.state)}
              <p className="muted">Document. {item.state === "changed" ? "It becomes the newest version." : ""} {item.note}</p>
              <SelectField name={`document-${i}`} label={`What to do with ${item.file.title}`} options={BRING_DOCUMENT} value="draft" />
            </li>
          ))}
        </ul>
      </Form>
    </div>
  );
}

export function FromWebsite({ onClose }: { onClose: () => void }) {
  const { done } = useBrain();
  const [found, setFound] = useState<Returns<"suggestFacts"> | null>(null);
  if (!found) {
    return (
      <Dialog title="Suggest facts from your website" onClose={onClose}>
        <Form submit="Read the website" busyLabel="Reading, this can take a minute…" onCancel={onClose} onSubmit={async (read) => {
          const answer = await call("suggestFacts", { body: { address: read("address") } });
          await done(answer.added > 0 ? `${plural(answer.added, "draft")} added from the website.` : "No new facts from the website.");
          setFound(answer);
        }}>
          <p>AI reads up to five public pages and drafts facts from them, each with the words it comes from. Nothing counts until you approve it.</p>
          <Field name="address" label="Your website" placeholder="https://" inputMode="url" autoComplete="url" autoCapitalize="none" spellCheck={false} />
        </Form>
      </Dialog>
    );
  }
  return (
    <Dialog title="Suggest facts from your website" onClose={onClose}>
      <div className="stack">
        <p><strong>{found.added > 0 ? `${plural(found.added, "new draft")} to look at.` : "No new facts this time."}</strong></p>
        {found.known > 0 && <p>{plural(found.known, "fact")} {found.known === 1 ? "was" : "were"} already here or set aside before.</p>}
        {found.dropped > 0 && <p>{plural(found.dropped, "suggestion")} {found.dropped === 1 ? "was" : "were"} dropped, because the page doesn't say {found.dropped === 1 ? "it" : "them"} word for word.</p>}
        <ul className="sources">{found.pages.map((page) => <li key={page.url}><code>{page.url}</code> <span className="muted">{page.read ? "Read." : page.note}</span></li>)}</ul>
        <div className="actions"><Button kind="main" onClick={onClose}>{found.added > 0 ? "Look at the drafts" : "Close"}</Button></div>
      </div>
    </Dialog>
  );
}
