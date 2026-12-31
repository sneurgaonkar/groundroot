// The library: files the team shares, as text to read and copy. The address says which one is open.
import { type ChangeEvent, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { LIBRARY_KINDS } from "../../core/api/write.ts";
import type { Returns } from "../../core/contract.ts";
import { ApiFailure, call, checkFields } from "../../web/api.ts";
import { Field, Form, SelectField, TextAreaField } from "../../web/form.tsx";
import { when } from "../../web/format.ts";
import { Icon, type IconName } from "../../web/icons.tsx";
import { Button, Dialog, Empty, ErrorNote, focusTitle, LateNote, type Row, Rows, Section, Skeleton, Tag } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { useAction, useLoad } from "../../web/use.ts";
import { type Library, library } from "./output.ts";

type File = Returns<"libraryFile">;
type Status = File["status"];
const PATH = "/m/write/library";
const KINDS: Record<File["kind"], string> = { skill: "AI skill", prompt: "Prompt", recipe: "Recipe" };
const ICONS: Record<File["kind"], IconName> = { skill: "ask", prompt: "chat", recipe: "write" };
const STATUS: Record<Status, { title: string; tone: "good" | "warn" | "plain" }> = {
  waiting: { title: "Waiting for an owner", tone: "warn" }, approved: { title: "Approved", tone: "good" }, refused: { title: "Refused", tone: "plain" }, retired: { title: "Out of use", tone: "plain" },
};
const linkTo = (id: string) => `${PATH}?${new URLSearchParams({ file: id })}`;
const newId = () => crypto.randomUUID().replaceAll("-", "");

export function LibraryPage({ body: first }: { body: Library }) {
  const [params] = useSearchParams();
  const [body, setBody] = useState(first);
  const [old, setOld] = useState(false);
  const id = params.get("file");
  /** What was done is saved by now, so a failure here only means that the list is out of date. */
  const reread = async () => {
    try {
      setBody(library.parse((await call("subPage", { params: { name: "write", page: "library" } })).body));
      setOld(false);
    } catch (error) {
      if (!(error instanceof ApiFailure)) throw error;
      setOld(true);
    }
  };
  const shown = useRef(id);
  useEffect(() => {
    if (shown.current === id) return;
    shown.current = id;
    window.scrollTo(0, 0);
    if (!id) focusTitle(); // An open file takes it once it is there.
  }, [id]);
  return (
    <>
      {old && <LateNote title="This list may be out of date.">Your change is saved, but we couldn't get the newest list. <Button onClick={() => void reread()}>Try again</Button></LateNote>}
      {id ? <OpenFile key={id} id={id} canEdit={body.canEdit} reread={reread} /> : <List body={body} reread={reread} />}
    </>
  );
}

type Item = Library["files"][number];
function List({ body: { canEdit, files, ours }, reread }: { body: Library; reread: () => Promise<void> }) {
  const { isOwner, workspace } = useSignedIn();
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState(false);
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const has = (...texts: string[]) => words.every((word) => texts.join(" ").toLowerCase().includes(word));
  const found = files.filter((file) => has(file.title, file.purpose, KINDS[file.kind], file.author ?? "", ...file.worksWith));
  const shipped = ours.filter((file) => has(file.title, file.purpose, "recipe"));
  const row = (file: Item): Row => ({
    id: file.id, icon: ICONS[file.kind], title: <Link to={linkTo(file.id)}>{file.title}</Link>,
    detail: <>{file.purpose}<br />{[KINDS[file.kind], file.worksWith.length > 0 && `for ${file.worksWith.join(", ")}`, `by ${file.author ?? "someone who left"}`, file.savedAt && when(file.savedAt, workspace.timeZone)].filter(Boolean).join(", ")}</>,
    aside: file.status === "approved" ? <Copy id={file.id} title={file.title} /> : <Tag tone={STATUS[file.status].tone}>{STATUS[file.status].title}</Tag>,
  });
  const approved = found.filter(({ status }) => status === "approved"), waiting = found.filter(({ status }) => status === "waiting"), rest = found.filter(({ status }) => status === "refused" || status === "retired");
  const add = canEdit && <Button kind="main" onClick={() => setAdding(true)}>Add a file</Button>;
  return (
    <>
      <div className="searcher library-find">
        <label htmlFor="library-search" className="hidden">Find a file</label>
        <Icon name="search" size={16} />
        <input id="library-search" type="search" placeholder="Find a file" value={search} autoComplete="off" onChange={(event) => setSearch(event.target.value)} />
      </div>
      <p role="status" className={found.length + shipped.length === 0 ? "muted" : "hidden"}>{found.length + shipped.length === 0 ? "Nothing matches. Try another word." : `${found.length + shipped.length} files`}</p>
      {waiting.length > 0 && (
        <Section title="Waiting for an owner" note={isOwner ? "Open each one, read it and decide. Until then only you and its author see it." : "Only you and the owners see these until one is approved."}>
          <Rows items={waiting.map(row)} empty="" />
        </Section>
      )}
      {(approved.length > 0 || !search) && (
        <Section title="From your team" note="Approved by an owner. Groundroot never runs a file. Copy it into the tool it is for." aside={approved.length > 0 && add}>
          {approved.length > 0 ? <Rows items={approved.map(row)} empty="" />
            : <Empty title="Nothing shared yet" action={add}>{canEdit ? "Add an AI skill or a prompt that works for you. Once an owner approves it, everyone here can copy it." : "When an owner approves a file, you'll find it here."}</Empty>}
        </Section>
      )}
      {shipped.length > 0 && (
        <Section title="Comes with Groundroot" note="The recipes behind Write, as text.">
          <Rows items={shipped.map(({ id, title, purpose }) => ({ id, icon: "write" as const, title: <Link to={linkTo(id)}>{title}</Link>, detail: purpose, aside: <Copy id={id} title={title} /> }))} empty="" />
        </Section>
      )}
      {rest.length > 0 && <details className="more"><summary>Refused or out of use ({rest.length})</summary><Rows items={rest.map(row)} empty="" /></details>}
      {adding && <Edit file={null} onClose={() => setAdding(false)} onSaved={reread} />}
    </>
  );
}

/** One click, also from the list: the text is fetched while the browser holds the copy open. */
function Copy({ id, title, body, main }: { id: string; title: string; body?: string; main?: boolean }) {
  const { say } = useSignedIn();
  const { busy, failure, run } = useAction();
  const copy = () => void run(async () => {
    let refused: unknown;
    const text = body === undefined ? call("libraryFile", { params: { id } }).then((file) => file.body, (error: unknown) => { refused = error; throw error; }) : Promise.resolve(body);
    try {
      await navigator.clipboard.write([new ClipboardItem({ "text/plain": text.then((words) => new Blob([words], { type: "text/plain" })) })]);
    } catch {
      await text.catch(() => {});
      throw refused ?? new ApiFailure("copy_blocked", "Your browser didn't let us copy.", "Open the file, select the text and copy it yourself.");
    }
    say(`Copied: ${title}.`);
  });
  return (
    <>
      <Button kind={main ? "main" : "plain"} label={main ? undefined : `Copy ${title}`} busy={busy} busyLabel="Copying…" onClick={copy}><Icon name="copy" size={16} />Copy</Button>
      {failure && <ErrorNote failure={failure} />}
    </>
  );
}

function OpenFile({ id, canEdit, reread }: { id: string; canEdit: boolean; reread: () => Promise<void> }) {
  const { data, failure, busy, reload } = useLoad("libraryFile", { params: { id } });
  const back = <p className="file-back"><Link className="back" to={PATH}><Icon name="back" size={16} />Back to the library</Link></p>;
  if (data) return <>{back}<FileView file={data} canEdit={canEdit} onChange={async () => { await Promise.all([reload(), reread()]); }} reread={reread} />{failure && <ErrorNote failure={failure} retry={() => void reload()} busy={busy} />}</>;
  return <>{back}{failure ? <ErrorNote failure={failure} retry={() => void reload()} busy={busy} /> : <Skeleton name="the file" />}</>;
}

function FileView({ file, canEdit, onChange, reread }: { file: File; canEdit: boolean; onChange: () => Promise<void>; reread: () => Promise<void> }) {
  const { isOwner, say, workspace } = useSignedIn();
  const navigate = useNavigate();
  const { busy, failure, run } = useAction();
  const [open, setOpen] = useState<"edit" | "delete" | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const { id, title, purpose, needs, worksWith, status, mark, body, author, savedAt } = file;
  const isOurs = id.startsWith("ours:");
  const decide = (to: "approved" | "refused" | "retired", done: string) => void run(async () => {
    await call("decideLibraryFile", { params: { id }, body: { to, mark } });
    say(done);
    await onChange();
  });
  const mayChange = !isOurs && (isOwner || (canEdit && file.isMine));
  return (
    <section aria-labelledby="file-title" className="stack">
      <div className="file-head">
        <h2 id="file-title" ref={heading} tabIndex={-1}>{title}</h2>
        {!isOurs && <Tag tone={STATUS[status].tone}>{STATUS[status].title}</Tag>}
        <p className="lead">{purpose}</p>
      </div>
      <dl className="sheet facts file-facts">
        <div><dt>Kind</dt><dd>{KINDS[file.kind]}</dd></div>
        <div><dt>By</dt><dd>{isOurs ? "Groundroot" : author ?? "Someone who left"}{savedAt && `, ${when(savedAt, workspace.timeZone)}`}</dd></div>
        <div><dt>Works with</dt><dd>{worksWith.join(", ") || (isOurs ? "Write, and any AI tool as a brief" : "Not written down")}</dd></div>
        <div><dt>What it needs</dt><dd>{needs ?? "Nothing written down"}</dd></div>
      </dl>
      {status === "waiting" && isOwner && <LateNote title="Read all of it before you approve.">It is for an AI tool, so it can hold orders to one. We looked for keys and personal data, and can't find every kind.</LateNote>}
      {failure && <ErrorNote failure={failure} />}
      <div className="actions">
        <Copy id={id} title={title} body={body} main={!(isOwner && status === "waiting")} />
        {isOwner && !isOurs && status !== "approved" && <Button kind={status === "waiting" ? "main" : "plain"} busy={busy} onClick={() => decide("approved", `Approved: ${title}.`)}>{status === "waiting" ? "Approve" : "Approve after all"}</Button>}
        {isOwner && status === "waiting" && <Button busy={busy} onClick={() => decide("refused", `Refused: ${title}.`)}>Refuse</Button>}
        {isOwner && !isOurs && status === "approved" && <Button busy={busy} onClick={() => decide("retired", `Out of use: ${title}.`)}>Take out of use</Button>}
        {mayChange && <Button onClick={() => setOpen("edit")}>Edit</Button>}
        {mayChange && <Button kind="quiet" onClick={() => setOpen("delete")}>Delete</Button>}
      </div>
      <pre className="snippet file-text" role="region" aria-label="Text of the file" tabIndex={0}>{body}</pre>
      {open === "edit" && <Edit file={file} onClose={() => setOpen(null)} onSaved={onChange} />}
      {open === "delete" && (
        <Dialog title={`Delete ${title}?`} onClose={() => setOpen(null)}>
          <Form submit="Delete it" busyLabel="Deleting…" danger onCancel={() => setOpen(null)} onSubmit={async () => {
            await call("deleteLibraryFile", { params: { id } });
            await reread();
            say(`Deleted: ${title}.`);
            void navigate(PATH);
          }}><p>It goes for everyone, and can't be brought back. Copies that people made stay with them.</p></Form>
        </Dialog>
      )}
    </section>
  );
}

const MOST = 40_000;
function Edit({ file, onClose, onSaved }: { file: File | null; onClose: () => void; onSaved: () => Promise<void> }) {
  const { say } = useSignedIn();
  const navigate = useNavigate();
  const [id] = useState(() => file?.id ?? newId());
  const [text, setText] = useState({ body: file?.body ?? "", from: 0 });
  const [problem, setProblem] = useState("");
  const pick = async (event: ChangeEvent<HTMLInputElement>) => {
    const picked = event.currentTarget.files?.[0];
    if (!picked) return;
    // Four bytes at most for a character.
    const body = picked.size <= 4 * MOST ? await picked.text().catch(() => null) : "\0";
    const isText = body !== null && !/[\0\uFFFD]/.test(body);
    setProblem(isText ? "" : body === null ? "We couldn't read this file. Pick it again, or paste the text below." : `Pick a text file, such as SKILL.md, with ${MOST.toLocaleString("en-US")} characters or fewer.`);
    if (isText) setText(({ from }) => ({ body, from: from + 1 }));
  };
  return (
    <Dialog title={file ? `Edit ${file.title}` : "Add a file to the library"} onClose={onClose}>
      <div className="wide">
        {file?.status === "approved" && <LateNote title="It needs an owner's yes again.">Once you save, nobody can copy it until an owner approves the new text.</LateNote>}
        <Form submit="Save" busyLabel="Looking through it…" onCancel={onClose} onSubmit={async (read) => {
          if (read("body").trim() === "") throw checkFields({ body: "Paste the text, or pick a file." });
          await call("saveLibraryFile", { params: { id }, body: {
            kind: LIBRARY_KINDS.find((kind) => kind === read("kind"))!, title: read("title"), purpose: read("purpose"), needs: read("needs").trim() || null,
            worksWith: [...new Set(read("worksWith").split(",").map((tool) => tool.trim()).filter(Boolean))], body: read("body"), mark: file?.mark ?? null,
          } });
          await onSaved();
          say("Saved. It waits for an owner.");
          onClose();
          if (!file) void navigate(linkTo(id));
        }}>
          <Field name="title" label="Title" defaultValue={file?.title} maxLength={80} autoComplete="off" />
          <Field name="purpose" label="What it is for, in one line" defaultValue={file?.purpose} maxLength={300} autoComplete="off" />
          <SelectField name="kind" label="Kind" value={file?.kind ?? "skill"} options={LIBRARY_KINDS.map((value) => ({ value, label: KINDS[value] }))} />
          <Field name="worksWith" label="AI tools it works with (optional)" defaultValue={file?.worksWith.join(", ")} autoComplete="off" hint="With a comma between them." />
          <Field name="needs" label="What it needs (optional)" defaultValue={file?.needs ?? ""} maxLength={300} autoComplete="off" hint="Such as a list of accounts, or access to your calendar." />
          <div className="field">
            <label htmlFor="library-file">Pick a text file (optional)</label>
            <input id="library-file" type="file" accept=".md,.txt,.markdown,text/*" onChange={(event) => void pick(event)} aria-describedby="library-file-said" />
            <p id="library-file-said" role="status" className={problem ? "field-error" : "hint"}>{problem || "Its text goes into the box below."}</p>
          </div>
          <TextAreaField key={text.from} name="body" label="Text" rows={12} defaultValue={text.body} spellCheck={false} hint="We look for keys, contact details and names from your CRM before we save it." />
        </Form>
      </div>
    </Dialog>
  );
}
