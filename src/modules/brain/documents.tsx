import { useState } from "react";
import type { Returns } from "../../core/contract.ts";
import { call } from "../../web/api.ts";
import { Field, Form, SelectField, TextAreaField } from "../../web/form.tsx";
import { dayOf } from "../../web/format.ts";
import { Button, Dialog, Load, Rows, Section } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { useLoad } from "../../web/use.ts";
import { useBrain } from "./shared.tsx";
import { Text } from "../../web/text.tsx";
import { keyFrom } from "./words.ts";

type Doc = Returns<"document">;
export function Documents() {
  const { body } = useBrain();
  const { timeZone } = useSignedIn().workspace;
  const [reading, setReading] = useState<string | null>(null);
  const [editing, setEditing] = useState<Doc | "new" | null>(null);
  return (
    <Section title="Documents" note="Longer texts, such as a messaging guide. Every saved version is kept.">
      <Rows empty="No documents yet." items={body.documents.map((item) => ({
        id: item.slug, icon: "page" as const, title: item.title,
        detail: `Version ${item.version}, saved ${item.savedByName ? `by ${item.savedByName} ` : ""}on ${dayOf(item.savedAt, timeZone)}`,
        aside: <Button kind="quiet" label={`Read ${item.title}`} onClick={() => setReading(item.slug)}>Read</Button>,
      }))} />
      {body.canEdit && <div><Button onClick={() => setEditing("new")}>Add a document</Button></div>}
      {reading && <Read slug={reading} onClose={() => setReading(null)} onEdit={(doc) => { setReading(null); setEditing(doc); }} />}
      {editing && <Edit from={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </Section>
  );
}

function Read({ slug, onClose, onEdit }: { slug: string; onClose: () => void; onEdit: (doc: Doc) => void }) {
  const { body } = useBrain();
  const { timeZone } = useSignedIn().workspace;
  const [version, setVersion] = useState<string>();
  const doc = useLoad("document", { params: { slug }, query: { version } });
  const newest = doc.data?.versions[0]?.version;
  return (
    <Dialog title={doc.data?.title ?? "Document"} onClose={onClose}>
      <div className="stack wide">
        <Load from={doc} name="the document">
          {(data) => (
            <>
              {data.versions.length > 1 && (
                <SelectField name="version" label="Version" value={String(data.version)} onChange={setVersion}
                  options={data.versions.map((one) => ({ value: String(one.version), label: `${one.version}${one.version === newest ? " (newest)" : ""}, ${dayOf(one.savedAt, timeZone)}${one.savedByName ? `, ${one.savedByName}` : ""}` }))} />
              )}
              {data.markdown ? <Text>{data.markdown}</Text> : <p className="muted">This document is empty.</p>}
            </>
          )}
        </Load>
        <div className="actions">
          <Button onClick={onClose}>Close</Button>
          {/* An older version is saved as a new one, so nothing after it is lost. */}
          {body.canEdit && doc.data && <Button kind="main" onClick={() => onEdit({ ...doc.data!, version: newest ?? doc.data!.version })}>{doc.data.version === newest ? "Edit" : "Go back to this version"}</Button>}
        </div>
      </div>
    </Dialog>
  );
}

function Edit({ from, onClose }: { from: Doc | null; onClose: () => void }) {
  const { done } = useBrain();
  return (
    <Dialog title={from ? `Edit ${from.title}` : "Add a document"} onClose={onClose}>
      <div className="wide">
        <Form submit="Save" busyLabel="Saving…" onCancel={onClose} onSubmit={async (read) => {
          const title = read("title");
          const slug = from?.slug ?? (keyFrom("", title).slice(1).replaceAll("_", "-") || "document");
          await call("saveDocument", { body: { slug, title, markdown: read("markdown"), seen: from?.version ?? null } });
          await done(`Saved: ${title}.`);
          onClose();
        }}>
          <Field name="title" label="Title" defaultValue={from?.title} maxLength={200} autoComplete="off" />
          <TextAreaField name="markdown" label="Text" rows={16} defaultValue={from?.markdown} hint="Markdown works: # for a heading, - for a list, **bold** and [a link](https://quillmere.example)." />
        </Form>
      </div>
    </Dialog>
  );
}
