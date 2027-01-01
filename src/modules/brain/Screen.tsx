import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import type { ScreenProps } from "../../core/module.ts";
import { ApiFailure, call, download } from "../../web/api.ts";
import { Button, Dialog, Empty, ErrorNote, LateNote, Load } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { useAction } from "../../web/use.ts";
import { LearnForm, useLearn } from "../../web/learn.tsx";
import { PriceCalculator } from "./calculator.tsx";
import { Documents } from "./documents.tsx";
import { EditFact } from "./edit.tsx";
import { Facts } from "./facts.tsx";
import { Keep } from "./keep.tsx";
import { type Body, type Calculator, type KeepCurrent, main, type Playbook } from "./output.ts";
import { PlaybookPage } from "./playbook.tsx";
import { Questions } from "./questions.tsx";
import { BrainContext } from "./shared.tsx";
import { ImportFiles } from "./transfer.tsx";
import { Setup, SetupState } from "./setup.tsx";
import { TYPES } from "./words.ts";

export default function Screen({ body }: ScreenProps<Body | Calculator | KeepCurrent | Playbook>) {
  if (!("page" in body)) return <Main body={body} />;
  if (body.page === "price-calculator") return <PriceCalculator body={body} />;
  return body.page === "keep-current" ? <Keep body={body} /> : <PlaybookPage body={body} />;
}

function Main({ body: first }: { body: Body }) {
  const { say } = useSignedIn();
  // The Playbook links here to add a fact of one kind.
  const asked = useSearchParams()[0].get("add");
  const [body, setBody] = useState(first);
  const [old, setOld] = useState(false);
  const [open, setOpen] = useState<{ kind: "add"; key?: string } | { kind: "import" | "learn" } | null>(() => (first.canEdit && asked && asked in TYPES ? { kind: "add", key: `${asked}.` } : null));
  const saving = useAction();
  /** The change itself is saved by now, so a failure here only means that the page is out of date. */
  const reread = useCallback(async (): Promise<Body | null> => {
    try {
      const page = await call("module", { params: { name: "brain" } });
      const next = main.parse(page.body);
      setBody(next);
      setOld(false);
      return next;
    } catch (error) {
      if (!(error instanceof ApiFailure)) throw error;
      setOld(true);
      return null;
    }
  }, []);
  const done = useCallback(async (message: string) => { say(message); await reread(); }, [say, reread]);
  const brain = useMemo(() => ({ body, done, reread }), [body, done, reread]);
  const close = () => setOpen(null);
  // How the reading of the website stands. Its drafts come onto the page while it goes on.
  const learn = useLearn(body.canEdit);
  const run = learn.data?.run ?? null, drafted = run?.found.reduce((sum, { drafts }) => sum + drafts, 0) ?? 0;
  const seen = useRef<string>(undefined);
  useEffect(() => {
    if (!run) return;
    const now = `${run.id} ${drafted} ${run.state}`;
    if (seen.current !== undefined && seen.current !== now) void reread();
    seen.current = now;
  }, [run, drafted, reread]);
  const empty = body.facts.length + body.drafts.length + body.questions.length + body.documents.length === 0;
  const reading = run?.state === "running";
  const add = (kind: "main" | "plain") => <Button kind={kind} onClick={() => setOpen({ kind: "add" })}>Add a fact</Button>;
  return (
    <BrainContext value={brain}>
      {old && <LateNote title="This may be out of date.">Your change is saved, but we couldn't get the newest version of this page. <Button onClick={() => void reread()}>Try again</Button></LateNote>}
      {body.canEdit && !(empty && !reading) && (
        <div className="actions tools bar-tools">
          {add("main")}
          {!reading && <Button onClick={() => setOpen({ kind: "learn" })}>Read website or files</Button>}
          <Button onClick={() => setOpen({ kind: "import" })}>Import</Button>
          {!empty && <Button busy={saving.busy} busyLabel="Exporting…" onClick={() => void saving.run(async () => {
            await download("exportBrain", "brain.zip");
            if ([...body.facts, ...body.drafts].some((fact) => fact.audience === "internal")) say("Exported, with your internal facts. Take those out before you share it: each says \"audience: internal\".");
          })}>Export</Button>}
        </div>
      )}
      {saving.failure && <ErrorNote failure={saving.failure} />}
      {run && <SetupState run={run} />}
      {reading && learn.failure && <LateNote title="We can't see how far it is.">The reading goes on without this page. <Button onClick={() => void learn.reload()}>Try again</Button></LateNote>}
      {!empty ? (
        <>
          <Questions />
          <Facts onAdd={(key) => setOpen({ kind: "add", key })}><Documents /></Facts>
        </>
      ) : !body.canEdit ? (
        <Empty icon="brain" title="Nothing here yet">Once an owner or editor approves a fact, you'll find it here.</Empty>
      ) : !reading && (
        <Setup learn={learn}>{add("plain")}<Button onClick={() => setOpen({ kind: "import" })}>Import</Button></Setup>
      )}
      {open?.kind === "add" && <EditFact from={null} suggest={open.key} onClose={close} />}
      {open?.kind === "import" && <ImportFiles onClose={close} />}
      {open?.kind === "learn" && (
        <Dialog title="Read your website, help docs or files" onClose={close}>
          <p className="before-form">AI drafts facts from what it reads, each with the words it comes from. Nothing counts until you approve it.</p>
          <Load from={learn} name="your website">{(data) => <LearnForm learn={data} submit="Start reading" onCancel={close} onStarted={async () => { await learn.reload(); close(); }} />}</Load>
        </Dialog>
      )}
    </BrainContext>
  );
}
