// Everything about the calls themselves: getting them in, saying what they were
// about, looking one up and deleting it. The Voices page shows it as one part.
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { call } from "../api.ts";
import { dayOf, number, plural } from "../format.ts";
import { Button, Dialog, Empty, ErrorNote, Load, Section, Tag } from "../parts.tsx";
import { useSignedIn } from "../session.tsx";
import { useAction, useLoad } from "../use.ts";
import { ConsentForm } from "./consent.tsx";
import { CallDialog } from "./detail.tsx";
import { MatchDialog, type CallItem } from "./match.tsx";
import { UploadDialog } from "./upload.tsx";

/** `onChanged`: for the page around it, which may show what the calls hold. */
export function CallsPanel({ onChanged }: { onChanged?: () => void }) {
  const { isOwner, person } = useSignedIn();
  const [changes, setChanges] = useState(0);
  const state = useLoad("callsState", undefined, String(changes));
  const [uploading, setUploading] = useState(false);
  const canEdit = person.role !== "reader";
  const changed = async () => { setChanges((n) => n + 1); onChanged?.(); };
  const [query, setQuery] = useSearchParams();
  const linked = query.get("open");
  const close = () => setQuery((old) => { old.delete("open"); return old; }, { replace: true, preventScrollReset: true });
  return (
    <Load from={state} name="your calls">
      {({ consent, keepDays, stored, questions }) => (
        <>
          {!consent && (
            <Section title={stored > 0 ? "No new transcripts come in" : "Before the first transcript"} id="consent" note="Everyone on your calls has to know and agree.">
              {isOwner ? <ConsentForm onDone={changed} /> : <p>An owner has to confirm first that everyone on your calls is told and agrees. Ask one to open this page.</p>}
            </Section>
          )}
          {canEdit && questions > 0 && <Questions count={questions} again={changes} onChanged={changed} />}
          <Section title="Calls" id="calls" note={`Transcripts are deleted ${plural(keepDays, "day")} after the call. Quotes marked safe to use stay.`}>
            {consent && canEdit && (
              <div className="actions">
                <Button kind="main" onClick={() => setUploading(true)}>Upload transcripts</Button>
                {isOwner && <Link className="button plain" to="/m/connections">Connect Fireflies or Fathom</Link>}
              </div>
            )}
            {stored === 0 ? (
              <Empty title="No calls yet">{!consent ? "They can come in once an owner has confirmed the consent." : canEdit ? "Upload a transcript, or connect the tool that records your calls." : "They show up here once an owner or editor adds them."}</Empty>
            ) : <List again={changes} onChanged={changed} />}
          </Section>
          {linked && <Linked key={linked} id={linked} onChanged={changed} onClose={close} />}
          {uploading && <UploadDialog onSaved={changed} onClose={() => setUploading(false)} />}
        </>
      )}
    </Load>
  );
}

/** A link from a company's page or a copied note opens one call, also an old one that isn't in the list. */
function Linked({ id, onChanged, onClose }: { id: string; onChanged: () => Promise<void>; onClose: () => void }) {
  const detail = useLoad("callDetail", { params: { id } });
  if (detail.data) return <CallDialog item={detail.data.call} onChanged={onChanged} onClose={onClose} />;
  return <Dialog title="One call" onClose={onClose}><div className="wide stack"><Load from={detail} name="this call" rows={5}>{() => null}</Load><div className="actions"><Button onClick={onClose}>Close</Button></div></div></Dialog>;
}

function Questions({ count, again, onChanged }: { count: number; again: number; onChanged: () => Promise<void> }) {
  const { workspace } = useSignedIn();
  const list = useLoad("calls", { query: { only: "questions" } }, String(again));
  const [open, setOpen] = useState<CallItem | null>(null);
  return (
    <Section title="Which deal was this about?" id="questions" note={`For ${plural(count, "call")}, more than one fits. We don't guess.`}>
      <Load from={list} name="the questions" rows={2}>
        {({ calls, before }) => (
          <>
            <ul className="rows">
              {calls.map((item) => (
                <li key={item.id}>
                  <div className="row-main"><span className="row-title">{item.title}</span><span className="muted">{dayOf(item.startedAt, workspace.timeZone)} · {item.company?.name ?? "More than one company"}</span></div>
                  <div className="row-aside"><Button label={`Pick the ${item.asks === "company" ? "company" : "deal"}: ${item.title}`} onClick={() => setOpen(item)}>Pick the {item.asks === "company" ? "company" : "deal"}</Button></div>
                </li>
              ))}
            </ul>
            {before && <p className="muted">These are the newest {number(calls.length)}. More show up as you answer them.</p>}
          </>
        )}
      </Load>
      {open && <MatchDialog item={open} onSaved={onChanged} onClose={() => setOpen(null)} />}
    </Section>
  );
}

const STATES: Record<CallItem["transcript"], { tone: "plain" | "good" | "warn"; word: string }> = {
  waiting: { tone: "plain", word: "Not read yet" }, read: { tone: "good", word: "Read" }, failed: { tone: "warn", word: "Couldn't be read" },
  refused: { tone: "warn", word: "Refused: no consent" }, gone: { tone: "plain", word: "Transcript deleted" }, none: { tone: "plain", word: "No transcript" },
};

/** The page is about what customers said, so this list starts short. */
const FEW = 5;

function List({ again, onChanged }: { again: number; onChanged: () => Promise<void> }) {
  const { workspace } = useSignedIn();
  const first = useLoad("calls", undefined, String(again));
  // The pages below the first belong to one first page. When that one is read again, they are too old.
  const [more, setMore] = useState<{ of: unknown; calls: CallItem[]; before: string | null } | null>(null);
  const [open, setOpen] = useState<CallItem | null>(null);
  const [few, setFew] = useState(true);
  const { busy, failure, run } = useAction();
  return (
    <Load from={first} name="the calls">
      {(page) => {
        const rest = more?.of === page ? more : null;
        const before = rest ? rest.before : page.before;
        const all = [...page.calls, ...(rest?.calls ?? [])];
        const cut = few && all.length > FEW + 2;
        return (
          <>
            <ul className="rows">
              {(cut ? all.slice(0, FEW) : all).map((item) => (
                <li key={item.id}>
                  <div className="row-main">
                    <span className="row-title">{item.title}</span>
                    <span className="muted">{[dayOf(item.startedAt, workspace.timeZone), item.company?.name ?? "No company", item.deal?.name].filter(Boolean).join(" · ")}{item.noCustomer ? ". No speaker is marked as a customer." : item.leftOut === "one_speaker" && ". Its transcript doesn't tell the speakers apart."}</span>
                  </div>
                  <div className="row-aside">{item.leftOut && item.transcript === "read" ? <Tag>Left out</Tag> : <Tag tone={STATES[item.transcript].tone}>{STATES[item.transcript].word}</Tag>}<Button kind="quiet" label={`Open: ${item.title}`} onClick={() => setOpen(item)}>Open</Button></div>
                </li>
              ))}
            </ul>
            {failure && <ErrorNote failure={failure} />}
            {cut && <div><Button onClick={() => setFew(false)}>Show more calls</Button></div>}
            {!cut && before && <div className="actions"><Button busy={busy} busyLabel="Loading…" onClick={() => void run(async () => {
              const next = await call("calls", { query: { before } });
              setMore({ of: page, calls: [...(rest?.calls ?? []), ...next.calls], before: next.before });
            })}>Show older calls</Button></div>}
            {open && <CallDialog item={open} onChanged={onChanged} onClose={() => setOpen(null)} />}
          </>
        );
      }}
    </Load>
  );
}
