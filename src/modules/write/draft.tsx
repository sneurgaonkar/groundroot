// One draft: the text with its open claims marked, a list of them beside it,
// and what there is to write from. Nothing here publishes or sends.
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { MOST_TEXT } from "../../core/api/write.ts";
import { ApiFailure, call } from "../../web/api.ts";
import { when } from "../../web/format.ts";
import { Button, Confirm, ErrorNote, LateNote, Load, Tag } from "../../web/parts.tsx";
import { useOpenLink, useSignedIn } from "../../web/session.tsx";
import { useAction, useLoad } from "../../web/use.ts";
import { Text } from "../../web/text.tsx";
import { Claims } from "./claims.tsx";
import { place, toHtml, toPlain, without } from "./copy.ts";
import { Export, Review, type Stop } from "./review.tsx";
import { type ClaimShown, type Draft, useWrite } from "./shared.tsx";

const CHECK_AFTER_MS = 800;
const MOST_UNDO = 20;
const CAN_SPAM = "https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business";
/** Text that wasn't saved when someone went to another page. It lives as long as this tab, and nowhere else. */
const unsaved = new Map<string, { title: string; text: string; mark: string }>();

export function DraftPage({ id }: { id: string }) {
  const { body } = useWrite();
  const draft = useLoad("draft", { params: { id } });
  return <Load from={draft} name="the draft">{(data) => (body.canEdit ? <Editor first={data} /> : <Reading draft={data} />)}</Load>;
}

function Reading({ draft }: { draft: Draft }) {
  const { workspace } = useSignedIn();
  return (
    <article className="sheet write-read">
      <div><h3>{draft.title}</h3><p className="muted">{draft.recipe}. Saved {when(draft.savedAt, workspace.timeZone)}{draft.by && ` by ${draft.by}`}</p></div>
      <Text>{draft.text}</Text>
      <div className="actions"><Copy text={draft.text} open={0} /></div>
    </article>
  );
}

function Editor({ first }: { first: Draft }) {
  const { reread } = useWrite();
  const { person, workspace, say } = useSignedIn();
  const navigate = useNavigate();
  const kept = `${person.id}:${first.id}`;
  const back = useRef(unsaved.get(kept));
  const [draft, setDraft] = useState(first);
  const [title, setTitle] = useState(back.current?.title ?? first.title);
  const [text, setText] = useState(back.current?.text ?? first.text);
  // The version this text builds on. Someone may have saved another one since.
  const [mark, setMark] = useState(back.current?.mark ?? first.mark);
  const [checked, setChecked] = useState<{ text: string; claims: ClaimShown[]; stops: Stop[] }>({ text: first.text, claims: first.claims, stops: first.stops });
  const [checkFailed, setCheckFailed] = useState<ApiFailure | null>(null);
  const [again, setAgain] = useState(0);
  const [undo, setUndo] = useState<string[]>([]);
  const [preview, setPreview] = useState(false);
  const [open, setOpen] = useState<"delete" | null>(null);
  const saving = useAction(), changing = useAction();
  const box = useRef<HTMLTextAreaElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const problem = useRef<HTMLDivElement>(null);
  const changed = title !== draft.title || text !== draft.text;

  useEffect(() => { if (saving.failure || changing.failure) problem.current?.querySelector<HTMLElement>("[role=alert]")?.focus(); }, [saving.failure, changing.failure]);
  useEffect(() => {
    if (!changed) { unsaved.delete(kept); return; }
    unsaved.set(kept, { title, text, mark });
    const stay = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener("beforeunload", stay);
    return () => removeEventListener("beforeunload", stay);
  }, [changed, kept, title, text, mark]);

  // Checks again shortly after the last change. The check uses no AI.
  useEffect(() => {
    if (checked.text === text) return;
    const stop = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const { claims, stops } = await call("checkDraft", { params: { id: draft.id }, body: { text }, signal: stop.signal });
        if (stop.signal.aborted) return;
        setChecked({ text, claims, stops });
        setCheckFailed(null);
      } catch (error) {
        if (!stop.signal.aborted) setCheckFailed(error instanceof ApiFailure ? error : new ApiFailure("page_error", "We couldn't check the claims.", "Try again."));
      }
    }, CHECK_AFTER_MS);
    return () => { clearTimeout(timer); stop.abort(); };
  }, [text, checked.text, draft.id, again]);

  const placed = place(text, checked.claims);
  const unsourced = placed.filter(({ claim }) => claim.why !== null);

  /** Text changed by a button can be taken back with one. What someone types, the browser takes back. */
  const change = (next: string) => { setUndo([text, ...undo].slice(0, MOST_UNDO)); setText(next.slice(0, MOST_TEXT)); setPreview(false); };
  const takeBack = () => { setText(undo[0]!); setUndo(undo.slice(1)); say("Taken back."); };
  const show = (start: number, end: number) => {
    setPreview(false);
    // After the text is drawn, in case the preview was open.
    requestAnimationFrame(() => {
      box.current?.focus({ preventScroll: true });
      box.current?.setSelectionRange(start, end);
      const at = unsourced.findIndex((item) => item.start === start);
      (layer.current?.querySelectorAll("mark")[at] ?? box.current)?.scrollIntoView({ block: "center" });
    });
  };
  const insert = (words: string) => {
    const at = box.current?.selectionEnd ?? text.length, before = text.slice(0, at), after = text.slice(at);
    const added = `${/\S$/.test(before) ? " " : ""}${words}`;
    change(before + added + after);
    say("Added to your draft.");
    requestAnimationFrame(() => { box.current?.focus({ preventScroll: true }); box.current?.setSelectionRange(at + added.length, at + added.length); });
  };

  /** What someone typed while the answer was on its way stays, and isn't saved yet. */
  const take = (next: Draft) => { setDraft(next); setTitle((now) => (now === title ? next.title : now)); setText((now) => (now === text ? next.text : now)); setMark(next.mark); setChecked({ text: next.text, claims: next.claims, stops: next.stops }); void reread(); };
  const saved = async (): Promise<Draft> => (changed ? await save() : draft);
  const save = async (): Promise<Draft> => {
    const next = await call("saveDraft", { params: { id: draft.id }, body: { title, text, mark } });
    take(next);
    return next;
  };
  const ready = async (is: boolean) => {
    const now = await saved();
    take(await call("readyDraft", { params: { id: draft.id }, body: { ready: is, mark: now.mark } }));
    say(is ? "Readers can see this draft now." : "Readers can't see this draft any more.");
  };
  const isReady = draft.status === "approved";
  // Parts that hold nothing but a blank are there to be written by hand.
  const outline = /^## .*\n\n\[[^\]\n]*\]$/m.test(first.text);
  const titleError = saving.failure?.fields.title;
  return (
    <div className="write-draft">
      <div className="write-main">
        {back.current && changed && <LateNote title="Your unsaved changes are back.">You left this page before you saved them. <Button onClick={() => { back.current = undefined; setTitle(draft.title); setText(draft.text); setMark(draft.mark); }}>Use the saved version</Button></LateNote>}
        {(draft.topic || draft.voice) && (
          <p className="muted">
            {draft.topic && <>For the topic <Link to="/m/write/topics">{draft.topic.title}</Link>. </>}
            {draft.voice && (draft.voice.open ? `In the voice of ${draft.voice.name ?? "someone who left"}.` : `It was written in the voice of ${draft.voice.name ?? "someone who left"}, whose profile isn't approved now. So no story in it counts as approved.`)}
          </p>
        )}
        {draft.notes.length > 0 && <ul className="notes">{draft.notes.map((note) => <li key={note}>{note}</li>)}</ul>}
        <div className="sheet write-desk">
        <div className="field">
          <label htmlFor="draft-title">Name of this draft</label>
          <input id="draft-title" type="text" value={title} maxLength={120} autoComplete="off" aria-invalid={titleError ? true : undefined} aria-describedby={titleError ? "draft-title-error" : undefined} onChange={(event) => setTitle(event.target.value)} />
          {titleError && <p id="draft-title-error" className="field-error">{titleError}</p>}
        </div>
        <div className="write-bar">
          <Button kind="main" busy={saving.busy} busyLabel="Saving…" onClick={() => void saving.run(save).then((ok) => { if (ok) say("Draft saved."); })}>Save</Button>
          <Button onClick={() => setPreview(!preview)}>{preview ? "Edit" : "Preview"}</Button>
          <Copy text={text} open={unsourced.length} />
          {undo.length > 0 && <Button onClick={takeBack}>Undo</Button>}
          <span className="muted">{changed ? "Not saved yet" : `Saved ${when(draft.savedAt, workspace.timeZone)}${draft.by ? ` by ${draft.by}` : ""}`}</span>
        </div>
        <div ref={problem}>
          {saving.failure && !titleError && <ErrorNote failure={saving.failure} />}
          {changing.failure && <ErrorNote failure={changing.failure} />}
        </div>
        {preview ? <div className="write-preview"><Text>{text}</Text></div> : (
          <div className="field">
            <label htmlFor="draft-text">Text</label>
            <div className="write-paper">
              {/* The same text behind the box draws the marks. A screen reader gets them from the list. */}
              <div ref={layer} className="write-layer" aria-hidden="true">{marked(text, unsourced)}</div>
              <textarea ref={box} id="draft-text" value={text} maxLength={MOST_TEXT} spellCheck aria-describedby="draft-text-hint" onChange={(event) => setText(event.target.value)} />
            </div>
            <p id="draft-text-hint" className="hint">## makes a heading, - a bullet and **two stars** bold. Fill in what stands in [square brackets].</p>
          </div>
        )}
        </div>
      </div>
      <aside className="write-side" aria-label="Help with this draft">
        <Claims placed={placed} blanks={blanksIn(text)} checking={checked.text !== text && !checkFailed} failure={checkFailed} retry={() => { setCheckFailed(null); setAgain(again + 1); }} onShow={show}
          onDelete={(start, end) => { change(without(text, start, end)); say("Sentence deleted. Undo is above the text."); }} onFact={() => { setChecked((old) => ({ ...old, text: "" })); }} />
        <Review draft={draft} text={text} changed={changed} stops={checked.stops} claims={unsourced.length} checking={checked.text !== text && !checkFailed} saved={saved} take={take} onReview={(review) => setDraft((old) => ({ ...old, review }))} onShow={show} />
        <section>
          <h3>Before you use it</h3>
          <ul className="plain-list">
            {draft.check.map((item) => <li key={item}>{item}</li>)}
            {draft.email && <li>US law covers business email too: an honest subject line, your postal address, and a way to opt out that works. <a href={CAN_SPAM} target="_blank" rel="noopener noreferrer">Read the CAN-SPAM guide (opens a new tab)</a></li>}
          </ul>
        </section>
        <details className="more" open={outline}>
          <summary>Facts and quotes to write from</summary>
          <Material material={draft.material} onInsert={insert} />
        </details>
        {draft.versions.length > 0 && (
          <details className="more">
            <summary>Earlier versions ({draft.versions.length})</summary>
            <ul className="write-items">
              {draft.versions.map((version, i) => (
                <li key={`${version.savedAt}-${i}`}>
                  <span>{when(version.savedAt, workspace.timeZone)}{version.by && ` by ${version.by}`}</span>
                  <Button kind="quiet" label={`Bring back the version of ${when(version.savedAt, workspace.timeZone)}`} onClick={() => { setTitle(version.title); change(version.text); say("That version is in the editor. Save to keep it."); }}>Bring back</Button>
                </li>
              ))}
            </ul>
          </details>
        )}
        <Export draft={draft} saved={saved} />
        <section>
          <h3>Who can see it</h3>
          {isReady ? <p><Tag tone="good">Readers can see it</Tag></p> : <p className="muted">Owners and editors only.</p>}
          {isReady && changed && <p className="muted">When you save, readers stop seeing it until you mark it ready again.</p>}
          {!isReady && unsourced.length > 0 && <p className="muted">You can mark it ready once every claim has a source.</p>}
          <div className="actions">
            <Button busy={changing.busy} busyLabel="Changing…" onClick={() => void changing.run(() => ready(!isReady))}>{isReady ? "Hide it from readers" : "Mark it ready for readers"}</Button>
            <Button kind="quiet" onClick={() => setOpen("delete")}>Delete draft</Button>
          </div>
        </section>
      </aside>
      {open === "delete" && (
        <Confirm title="Delete this draft?" yes="Delete it" busyLabel="Deleting…" danger onClose={() => setOpen(null)} onYes={async () => { await call("deleteDraft", { params: { id: draft.id } }); unsaved.delete(kept); await reread(); say("The draft is deleted."); void navigate("/m/write"); }}>
          <p>{draft.title}</p>
          <p>Its earlier versions go too, for everyone. You can't undo this.</p>
        </Confirm>
      )}
    </div>
  );
}

/** Blanks for the writer, such as "[Your phone number]". */
const blanksIn = (text: string) => [...text.matchAll(/\[[^\]\n]+\](?!\()/g)].map((match) => ({ text: match[0], start: match.index, end: match.index + match[0].length }));

function marked(text: string, places: readonly { start: number; end: number }[]): ReactNode[] {
  const out: ReactNode[] = [];
  let at = 0;
  for (const { start, end } of places) { out.push(text.slice(at, start), <mark key={start}>{text.slice(start, end)}</mark>); at = end; }
  // A last empty line has no height of its own.
  return [...out, `${text.slice(at)}\n`];
}

function Copy({ text, open }: { text: string; open: number }) {
  const { say } = useSignedIn();
  const { failure, run } = useAction();
  const copy = (write: () => Promise<void>) => void run(async () => {
    try {
      await write();
    } catch {
      throw new ApiFailure("copy_blocked", "Your browser didn't let us copy.", "Select the text and copy it yourself.");
    }
    say(open > 0 ? `Copied. ${open === 1 ? "One claim still needs" : `${open} claims still need`} a source.` : "Copied.");
  });
  return (
    <>
      <Button onClick={() => copy(() => navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([toHtml(text)], { type: "text/html" }), "text/plain": new Blob([toPlain(text)], { type: "text/plain" }) })]))}>Copy</Button>
      <Button kind="quiet" onClick={() => copy(() => navigator.clipboard.writeText(toPlain(text)))}>Copy as plain text</Button>
      {failure && <ErrorNote failure={failure} />}
    </>
  );
}

function Material({ material: { facts, quotes }, onInsert }: { material: Draft["material"]; onInsert: (words: string) => void }) {
  const opens = useOpenLink();
  if (facts.length + quotes.length === 0) return <p className="muted">There are no approved facts for this yet. <Link to="/m/brain">Add some in the Brain</Link>, and they appear here.</p>;
  return (
    <ul className="write-items">
      {quotes.map((quote) => (
        <li key={quote.text}>
          <span><q>{quote.text}</q> <span className="muted">{quote.company}</span></span>
          <Button kind="quiet" label={`Insert the quote: ${quote.text}`} onClick={() => onInsert(`“${quote.text}” (${quote.company})`)}>Insert</Button>
        </li>
      ))}
      {facts.map((fact, i) => (
        <li key={i}>
          <span>{fact.text} {opens(fact.link) && <a href={fact.link!} target="_blank" rel="noopener" aria-label={`Source: ${fact.label} (opens a new tab)`}>Source</a>}</span>
          <Button kind="quiet" label={`Insert: ${fact.text}`} onClick={() => onInsert(fact.text)}>Insert</Button>
        </li>
      ))}
    </ul>
  );
}
