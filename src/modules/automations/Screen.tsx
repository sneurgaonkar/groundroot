import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { READY } from "../../automations/ready.ts";
import { loadSkill } from "../../automations/routine-skill.ts";
import { SkillProblem } from "../../automations/skill.ts";
import { textFor } from "../../automations/words.ts";
import { BY_ADDRESS, type Rule } from "../../core/api/automations.ts";
import { LIMIT, type Routine, type Understood } from "../../core/api/routines.ts";
import type { ScreenProps } from "../../core/module.ts";
import { ApiFailure, call } from "../../web/api.ts";
import { Field, Form } from "../../web/form.tsx";
import { Button, Dialog, Empty, LateNote, Section } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { useAction } from "../../web/use.ts";
import { Builder } from "./builder.tsx";
import { List, Switch } from "./list.tsx";
import { RoutineForm } from "./routine-form.tsx";
import { Words } from "./words-box.tsx";
import { output, type Body } from "./output.ts";
import { PageContext, usePage } from "./shared.tsx";

const NEW: Rule = { title: "", when: "deal_quiet", days: 14, move: null, at: null, only: [], steps: [{ do: "note", after: null, to: BY_ADDRESS, text: textFor("deal_quiet", false), names: false }], anytime: false };
const NEW_ROUTINE: Routine = { title: "", instruction: "", when: "set_time", days: null, move: null, at: { weekdays: [1], clock: "09:00" }, tool: null, only: [], reads: ["numbers"], to: { to: "draft" }, names: false, limit: LIMIT.usual, anytime: false };
/** One that isn't saved yet: from the box, a file, or nothing. */
type Started = Exclude<Understood, { kind: "question" }>;
const rule = (one: Rule): Started => ({ kind: "rule", rule: one, open: [] }), routine = (one: Routine): Started => ({ kind: "routine", routine: one, open: [] });

export default function Screen({ body: first }: ScreenProps<Body>) {
  const { say, person } = useSignedIn();
  const [query] = useSearchParams();
  const navigate = useNavigate();
  const [body, setBody] = useState(first);
  const [old, setOld] = useState(false);
  const [loaded, setLoaded] = useState<Started | null>(null);
  // Going back from the form brings back what was typed.
  const [words, setWords] = useState("");
  // A page kept from before is followed by a newer one.
  useEffect(() => setBody(first), [first]);
  const reread = useCallback(async () => {
    try {
      setBody(output.parse((await call("module", { params: { name: "automations" } })).body));
      setOld(false);
    } catch (error) {
      if (!(error instanceof ApiFailure)) throw error;
      setOld(true);
    }
  }, []);
  const done = useCallback(async (message: string) => { say(message); await reread(); }, [say, reread]);
  const page = useMemo(() => ({ body, done }), [body, done]);
  const build = (what: string) => void navigate(`?${new URLSearchParams({ build: what })}`);
  const asked = person.role === "reader" ? null : query.get("build");
  const mine = body.automations.find(({ id }) => id === asked);
  const ready = READY.find(({ id }) => id === asked)?.rule;
  const start = asked === null ? null : mine?.rule ? rule(mine.rule) : mine?.routine ? routine(mine.routine) : ready ? rule(ready) : asked === "filled" ? loaded : asked === "new" ? rule(NEW) : asked === "routine" ? routine(NEW_ROUTINE) : null;
  const close = () => void navigate("/m/automations");
  return (
    <PageContext value={page}>
      {old && <LateNote title="This may be out of date.">We couldn't get the newest version of this page. <Button onClick={() => void reread()}>Try again</Button></LateNote>}
      {asked !== null && start ? <Opened key={asked} title={`${mine ? "Change" : "New"} ${start.kind === "rule" ? mine ? "an automation" : "automation" : mine ? "a routine" : "routine"}`}>{start.kind === "rule"
        ? <Builder id={mine?.id ?? null} rule={start.rule} isNew={!mine} open={start.open} onClose={close} />
        : <RoutineForm id={mine?.id ?? null} routine={start.routine} isNew={!mine} isTheirs={mine?.mine === false} open={start.open} onClose={close} />}</Opened>
        : asked !== null ? <Empty icon="steps" title="That automation isn't here any more" action={<Button kind="main" onClick={() => void navigate("/m/automations")}>See all automations</Button>}>Someone may have removed it, or the address is wrong.</Empty>
        : person.role === "reader" ? (body.yours.length > 0 ? <Yours /> : <Empty icon="steps" title="No automation writes to you">If one does, you can turn it off for yourself here.</Empty>)
        : <Overview words={words} onWords={setWords} onBuild={build} onStart={(one) => { setLoaded(one); build("filled"); }} />}
    </PageContext>
  );
}

/** The builder takes the page's place, so whoever can't see it hears that it opened. */
function Opened({ title, children }: { title: string; children: React.ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return <section aria-label={title}><h2 ref={heading} tabIndex={-1}>{title}</h2>{children}</section>;
}

function Overview({ words, onWords, onBuild, onStart }: { words: string; onWords: (text: string) => void; onBuild: (what: string) => void; onStart: (one: Started) => void }) {
  const { body: { automations, yours } } = usePage();
  const [loading, setLoading] = useState(false);
  return (
    <>
      <Words text={words} onText={onWords} onUnderstood={onStart} />
      <div className="actions tools"><Button onClick={() => onBuild("new")}>Build a rule</Button><Button onClick={() => onBuild("routine")}>Write a routine</Button><Button onClick={() => setLoading(true)}>Load a file</Button></div>
      {automations.length > 0 && <List onBuild={onBuild} />}
      {yours.length > 0 && <Yours />}
      <Section title="Ready-made" note="Each opens with everything filled in. You pick who hears it.">
        <ul className="rows">{READY.map(({ id, about, rule }) => (
          <li key={id}><div className="row-main"><span className="row-title">{rule.title}</span><span className="muted">{about}</span></div><div className="row-aside"><Button label={`Use this: ${rule.title}`} onClick={() => onBuild(id)}>Use this</Button></div></li>
        ))}</ul>
      </Section>
      {loading && <LoadFile onClose={() => setLoading(false)} onLoaded={onStart} />}
    </>
  );
}

function LoadFile({ onClose, onLoaded }: { onClose: () => void; onLoaded: (one: Started) => void }) {
  const [file, setFile] = useState<File | null>(null);
  return (
    <Dialog title="Load an automation from a file" onClose={onClose}>
      <Form submit="Open it" busyLabel="Reading…" onCancel={onClose} onSubmit={async () => {
        if (!file) throw new ApiFailure("bad_input", "No file is picked.", "Pick a file first.", undefined, { file: "Pick a file." });
        try {
          onLoaded({ ...loadSkill(file.size > 200_000 ? " ".repeat(20_001) : await file.text()), open: [] });
        } catch (error) {
          if (!(error instanceof SkillProblem)) throw error;
          throw new ApiFailure("bad_input", error.message, "Nothing was loaded. Ask whoever gave you the file, or build it here.");
        }
      }}>
        <p>A file is only text. It can't do anything that you couldn't fill in here. It opens in its form first, with everything it may read. You pick people, and it is off until you turn it on.</p>
        <Field name="file" label="Skill file" type="file" accept=".md,text/markdown,text/plain" hint="A SKILL.md that someone downloaded from Groundroot." onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
      </Form>
    </Dialog>
  );
}

/** What comes to this very person. Turning one off here changes nothing for anyone else. */
function Yours() {
  const { body: { yours }, done } = usePage();
  const { busy, run } = useAction();
  const { say } = useSignedIn();
  return (
    <Section id="yours" title="Notes to you" note="Turn one off for yourself. Everyone else still gets theirs.">
      <ul className="rows">{yours.map(({ id, title, sentence, muted }) => (
        <li key={id}>
          <div className="row-main automation"><span className="row-title" id={`yours-${id}`}>{title}</span><span className="muted">{sentence}</span></div>
          <div className="row-aside"><Switch on={!muted} busy={busy} labelledBy={`yours-${id}`} onClick={() => void run(async () => {
            await call("muteAutomation", { params: { id }, body: { muted: !muted } });
            await done(muted ? "You get these notes again." : "You don't get these notes any more.");
          }).then((ok) => { if (!ok) say("That didn't work. Try again."); })} /></div>
        </li>
      ))}</ul>
    </Section>
  );
}
