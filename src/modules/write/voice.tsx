// How the signed-in person writes. Nobody else can open, change or approve it.
import { useRef, useState } from "react";
import { MOST_STORIES } from "../../core/api/studio.ts";
import { ApiFailure, call } from "../../web/api.ts";
import { when } from "../../web/format.ts";
import { Button, Confirm, ErrorNote, LateNote, Section, Tag } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { useAction } from "../../web/use.ts";
import { voice as shape, type VoiceBody } from "./output.ts";

type Story = { key: string; title: string; text: string };
const keyed = (stories: { title: string; text: string }[]): Story[] => stories.map((story) => ({ key: crypto.randomUUID(), ...story }));
const fieldsOf = (mine: VoiceBody["mine"]) => ({ about: mine?.about ?? "", how: mine?.how ?? "", avoid: mine?.avoid.join(", ") ?? "", stories: keyed(mine?.stories ?? []) });

export function VoicePage({ body: first }: { body: VoiceBody }) {
  const { say, workspace } = useSignedIn();
  const [{ mine, others }, setBody] = useState(first);
  const [fields, setFields] = useState(() => fieldsOf(first.mine));
  const [old, setOld] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const { busy, failure, run } = useAction();
  const form = useRef<HTMLFormElement>(null);
  const reread = async () => {
    try {
      const next = shape.parse((await call("subPage", { params: { name: "write", page: "voice" } })).body);
      setBody(next);
      setFields(fieldsOf(next.mine));
      setOld(false);
    } catch (error) {
      if (!(error instanceof ApiFailure)) throw error;
      setOld(true);
    }
  };
  const save = (approve: boolean) => void run(async () => {
    await call("saveVoice", { body: { about: fields.about, how: fields.how, avoid: [...new Set(fields.avoid.split(/[,\n]/).map((word) => word.trim()).filter(Boolean))], stories: fields.stories.map(({ title, text }) => ({ title, text })), approve, mark: mine?.mark ?? null } });
    say(approve ? "Approved. Your team can write drafts in your voice now." : "Saved. Nobody can use it until you approve it.");
    await reread();
  }).then((ok) => { if (!ok) requestAnimationFrame(() => (form.current?.querySelector<HTMLElement>("[aria-invalid=true]") ?? form.current?.querySelector<HTMLElement>("[role=alert]"))?.focus()); });
  const problem = (key: string) => failure?.fields[key];
  const input = (key: string, hint = false) => ({ id: `voice-${key}`, "aria-invalid": problem(key) ? (true as const) : undefined, "aria-describedby": [hint && `voice-${key}-hint`, problem(key) && `voice-${key}-error`].filter(Boolean).join(" ") || undefined });
  const wrong = (key: string) => problem(key) && <p id={`voice-${key}-error`} className="field-error">{problem(key)}</p>;
  const change = (at: number, next: Partial<Story>) => setFields({ ...fields, stories: fields.stories.map((story, i) => (i === at ? { ...story, ...next } : story)) });
  const avoidProblem = Object.entries(failure?.fields ?? {}).find(([key]) => key.startsWith("avoid"))?.[1];
  return (
    <>
      {old && <LateNote title="This page may be out of date.">Your change is saved, but we couldn't get the newest version. <Button onClick={() => void reread()}>Try again</Button></LateNote>}
      <p className="fixed voice-state">{mine?.approvedAt ? <><Tag tone="good">Approved</Tag> You approved this {when(mine.approvedAt, workspace.timeZone)}. Owners and editors can pick your name for a draft.</> : mine ? <><Tag tone="warn">Not approved</Tag> Nobody can use it until you approve it.</> : "Say how you write and which stories may be told. Only you see this page, and nothing is used until you approve it."}</p>
      <form ref={form} className="stack voice-form" noValidate onSubmit={(event) => { event.preventDefault(); save(true); }}>
        {failure && Object.keys(failure.fields).length === 0 && <ErrorNote failure={failure} />}
        <Section title="How you write">
          <div className="stack">
            <div className="field"><label htmlFor="voice-about">What you do, in a line</label><input {...input("about")} type="text" maxLength={300} autoComplete="off" value={fields.about} onChange={(event) => setFields({ ...fields, about: event.target.value })} />{wrong("about")}</div>
            <div className="field"><label htmlFor="voice-how">How you write</label><textarea {...input("how", true)} rows={5} maxLength={2_000} value={fields.how} onChange={(event) => setFields({ ...fields, how: event.target.value })} /><p id="voice-how-hint" className="hint">Such as: short sentences, starts with what happened, no jokes. You can paste a paragraph you like.</p>{wrong("how")}</div>
            <div className="field"><label htmlFor="voice-avoid">Words you never use (optional)</label><input id="voice-avoid" type="text" autoComplete="off" value={fields.avoid} aria-invalid={avoidProblem ? true : undefined} aria-describedby={`voice-avoid-hint${avoidProblem ? " voice-avoid-error" : ""}`} onChange={(event) => setFields({ ...fields, avoid: event.target.value })} /><p id="voice-avoid-hint" className="hint">With a comma between them. The quality check marks them.</p>{avoidProblem && <p id="voice-avoid-error" className="field-error">{avoidProblem}</p>}</div>
          </div>
        </Section>
        <Section title="Your stories" note="The only things a draft may say happened to you. Leave out names of people who didn't agree.">
          <div className="stack">
            {fields.stories.length === 0 && <p className="muted">No stories yet. Without one, a draft in your voice can't say that anything happened to you.</p>}
            {fields.stories.map((story, i) => (
              <fieldset key={story.key} className="field">
                <legend>Story {i + 1}</legend>
                <label htmlFor={`voice-stories.${i}.title`}>Name</label>
                <input {...input(`stories.${i}.title`)} type="text" maxLength={100} autoComplete="off" value={story.title} onChange={(event) => change(i, { title: event.target.value })} />{wrong(`stories.${i}.title`)}
                <label htmlFor={`voice-stories.${i}.text`}>What happened</label>
                <textarea {...input(`stories.${i}.text`)} rows={4} maxLength={1_500} value={story.text} onChange={(event) => change(i, { text: event.target.value })} />{wrong(`stories.${i}.text`)}
                <div className="actions"><Button kind="quiet" label={`Take out story ${i + 1}`} onClick={() => setFields({ ...fields, stories: fields.stories.filter((_, at) => at !== i) })}>Take out</Button></div>
              </fieldset>
            ))}
            {fields.stories.length < MOST_STORIES ? <div className="actions"><Button onClick={() => setFields({ ...fields, stories: [...fields.stories, ...keyed([{ title: "", text: "" }])] })}>Add a story</Button></div> : <p className="muted">That is the most we keep: {MOST_STORIES} stories.</p>}
          </div>
        </Section>
        <div className="actions">
          <Button type="submit" kind="main" busy={busy} busyLabel="Saving…">Save and approve</Button>
          <Button busy={busy} busyLabel="Saving…" onClick={() => save(false)}>Save for later</Button>
          {mine && <Button kind="quiet" onClick={() => setDeleting(true)}>Delete my profile</Button>}
        </div>
        <p className="muted">We compare words to see whether a story in a draft is one of yours. That can't catch everything, so read a draft before it goes out in your name.</p>
      </form>
      {others.length > 0 && <Section title="Others you can write for" note="They approved their own profile. What is in it stays with them."><ul className="plain-list">{others.map((name, i) => <li key={i}>{name}</li>)}</ul></Section>}
      {deleting && (
        <Confirm title="Delete your voice profile?" yes="Delete it" busyLabel="Deleting…" danger onClose={() => setDeleting(false)} onYes={async () => { await call("deleteVoice"); say("Your voice profile is deleted."); await reread(); }}>
          <p>Drafts in your voice stay. But your stories count for nothing any more, so those drafts can't be marked ready while they tell one.</p>
        </Confirm>
      )}
    </>
  );
}
