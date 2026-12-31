import { useCallback, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import type { ScreenProps } from "../../core/module.ts";
import { ApiFailure, call, download } from "../../web/api.ts";
import { Button, Empty, ErrorNote, LateNote } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { useAction } from "../../web/use.ts";
import { PriceCalculator } from "./calculator.tsx";
import { Documents } from "./documents.tsx";
import { EditFact } from "./edit.tsx";
import { Facts } from "./facts.tsx";
import { Keep } from "./keep.tsx";
import { type Body, type Calculator, type KeepCurrent, main, type Playbook } from "./output.ts";
import { PlaybookPage } from "./playbook.tsx";
import { Questions } from "./questions.tsx";
import { BrainContext } from "./shared.tsx";
import { FromWebsite, ImportFiles } from "./transfer.tsx";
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
  const [open, setOpen] = useState<{ kind: "add"; key?: string } | { kind: "import" | "website" } | null>(() => (first.canEdit && asked && asked in TYPES ? { kind: "add", key: `${asked}.` } : null));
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
  const empty = body.facts.length + body.drafts.length + body.questions.length + body.documents.length === 0;
  const add = <Button kind="main" onClick={() => setOpen({ kind: "add" })}>Add a fact</Button>;
  return (
    <BrainContext value={brain}>
      {old && <LateNote title="This may be out of date.">Your change is saved, but we couldn't get the newest version of this page. <Button onClick={() => void reread()}>Try again</Button></LateNote>}
      {body.canEdit && (
        <div className="actions tools bar-tools">
          {!empty && add}
          <Button onClick={() => setOpen({ kind: "website" })}>Suggest from your website</Button>
          <Button onClick={() => setOpen({ kind: "import" })}>Import</Button>
          {!empty && <Button busy={saving.busy} busyLabel="Exporting…" onClick={() => void saving.run(async () => {
            await download("exportBrain", "brain.zip");
            if ([...body.facts, ...body.drafts].some((fact) => fact.audience === "internal")) say("Exported, with your internal facts. Take those out before you share it: each says \"audience: internal\".");
          })}>Export</Button>}
        </div>
      )}
      {saving.failure && <ErrorNote failure={saving.failure} />}
      {empty ? (
        <Empty icon="brain" title="Nothing here yet" action={body.canEdit && add}>
          {body.canEdit ? "The brain holds what your company says is true: what it sells, what a lead is, how it writes. Start with one fact." : "Once an owner or editor approves a fact, you'll find it here."}
        </Empty>
      ) : (
        <>
          <Questions />
          <Facts onAdd={(key) => setOpen({ kind: "add", key })}><Documents /></Facts>
        </>
      )}
      {open?.kind === "add" && <EditFact from={null} suggest={open.key} onClose={close} />}
      {open?.kind === "import" && <ImportFiles onClose={close} />}
      {open?.kind === "website" && <FromWebsite onClose={close} />}
    </BrainContext>
  );
}
