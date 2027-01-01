// The quotes. The words come from the transcript. Only the summary is the AI's, and it says so.
import { useId, useState } from "react";
import { ApiFailure, call } from "../../web/api.ts";
import type { Input } from "../../web/api.ts";
import { day, words } from "../../web/format.ts";
import { Icon } from "../../web/icons.tsx";
import { Button, ErrorNote, Load, Tag } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { useAction, useLoad } from "../../web/use.ts";
import { PROMISE } from "../../voices/topics.ts";
import type { Body } from "./output.ts";

type Quote = Body["quotes"][number];

/** Goes with a copied quote that isn't word for word. */
const NAME_NOTE = "[name] stands for a person's name. The rest is word for word.";

/** Seconds into a call, as a player shows them: 754 becomes 12:34. */
const clockOf = (second: number): string => {
  const [hours, minutes, seconds] = [Math.floor(second / 3600), Math.floor(second / 60) % 60, Math.floor(second % 60)];
  const two = (value: number) => String(value).padStart(2, "0");
  return hours > 0 ? `${hours}:${two(minutes)}:${two(seconds)}` : `${minutes}:${two(seconds)}`;
};
/** Where the company stood on the day of the call. */
export const CALLED = { sales: "someone who hadn't bought yet", customer: "already a customer" } as const;
/** What else is known about who said it: "Job: operations", and what the CRM says about the company. */
const aboutOf = ({ about }: Quote): string => (about ? [about.role && `Job: ${about.role}`, about.companyType, about.call && CALLED[about.call]].filter(Boolean).join(", ") : "");
const sourceOf = ({ company, callTitle, day: on, second }: Quote): string => [company, callTitle, on && day(on), second !== null && `${clockOf(second)} into the call`].filter(Boolean).join(", ");

export function Quotes({ view, asked }: { view: Body; asked: NonNullable<Input<"voices">["query"]> }) {
  const [more, setMore] = useState<{ quotes: Quote[]; more: boolean }>({ quotes: [], more: view.more });
  const { busy, failure, run } = useAction();
  // Reading new calls can move a quote to the next page. It still shows once.
  const all = [...new Map([...view.quotes, ...more.quotes].map((quote) => [quote.id ?? quote.lineId, quote])).values()];
  return (
    <>
      <ul className="voice-list">{all.map((quote) => <One key={quote.id ?? quote.lineId} quote={quote} canEdit={view.canEdit} canOpen={view.canOpen} />)}</ul>
      {failure && <ErrorNote failure={failure} />}
      {more.more && <div className="actions"><Button busy={busy} busyLabel="Loading…" onClick={() => void run(async () => {
        const next = await call("voices", { query: { ...asked, after: String(view.quotes.length + more.quotes.length) } });
        setMore((old) => ({ quotes: [...old.quotes, ...next.quotes], more: next.more }));
      })}>Show more</Button></div>}
    </>
  );
}

function One({ quote, canEdit, canOpen }: { quote: Quote; canEdit: boolean; canOpen: boolean }) {
  const { id, lineId, topic, text, summary, about } = quote;
  const { say } = useSignedIn();
  const [safe, setSafe] = useState(quote.safe);
  const [open, setOpen] = useState(false);
  const { busy, failure, run } = useAction();
  const source = useId();
  const ours = topic === PROMISE;
  // Every button on this page says the same words, so each also names its quote.
  const its = `quote from ${sourceOf(quote)}`;
  const copy = () => void run(async () => {
    try {
      await navigator.clipboard.writeText(`"${text}"\n${ours ? "Said by our team to " : ""}${[sourceOf(quote), !ours && aboutOf(quote)].filter(Boolean).join(". ")}${about?.nameTaken ? `\n${NAME_NOTE}` : ""}`);
    } catch {
      throw new ApiFailure("copy_blocked", "Your browser didn't let us copy.", "Select the text and copy it yourself.");
    }
    say("Copied, with where it comes from.");
  });
  const mark = () => void run(async () => {
    await call("markQuote", { params: { id: id! }, body: { safe: !safe } });
    setSafe(!safe);
    say(safe ? "This quote is no longer marked safe to use." : "Marked safe to use. Everyone in the workspace can see this quote now.");
  });
  return (
    <li>
      <span className="quote-sign"><Icon name="quote" size={20} /></span>
      <blockquote aria-describedby={source}>{text}</blockquote>
      <p id={source} className="muted">{ours && "Your team, to "}{sourceOf(quote)}{!ours && aboutOf(quote) && <><br />{aboutOf(quote)}</>}</p>
      {summary && <p className="by-ai"><span className="muted">Written by AI:</span> {summary}</p>}
      <p className="tags">{topic && !ours && <Tag>{words(topic)}</Tag>}{about?.theme && <Tag>Theme: {about.theme}</Tag>}{about?.strong && <Tag tone="strong">Strong quote</Tag>}{about?.nameTaken && <Tag>A name was taken out</Tag>}{id === null && <Tag>A line from a call, not a picked quote</Tag>}{safe && <Tag tone="good">Safe to use</Tag>}</p>
      <div className="actions">
        <Button kind="quiet" label={`Copy the ${its}`} onClick={copy}><Icon name="copy" size={16} />Copy</Button>
        {canOpen && lineId && <Button kind="quiet" label={`${open ? "Hide" : "Show"} the lines around it: the ${its}`} expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide the lines around it" : "Show the lines around it"}</Button>}
        {canEdit && id && !ours && <Button kind="quiet" label={safe ? `Not safe to use: the ${its}` : `Mark safe to use: the ${its}`} busy={busy} busyLabel="Saving…" onClick={mark}>{safe ? "Not safe to use" : "Mark safe to use"}</Button>}
      </div>
      {failure && <ErrorNote failure={failure} />}
      {open && <Around id={lineId!} />}
    </li>
  );
}

function Around({ id }: { id: string }) {
  const lines = useLoad("aroundQuote", { params: { id } });
  return (
    <Load from={lines} name="the lines around it" rows={3}>
      {(data) => (
        <ol className="around" aria-label="The lines around this quote">
          {data.lines.map(({ id: line, who, text, second, isIt }) => (
            <li key={line} className={isIt ? "it" : undefined}>
              <span className="muted">{who === "us" ? "Your team" : "Customer"}{second !== null && `, ${clockOf(second)}`}{isIt && ", this quote"}</span>
              <span>{text}</span>
            </li>
          ))}
        </ol>
      )}
    </Load>
  );
}
