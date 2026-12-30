// The quality check beside a draft: what stops it, what could be better, and
// what the check couldn't look at.
import { useState } from "react";
import { call, download } from "../../web/api.ts";
import { plural, when } from "../../web/format.ts";
import { Button, Confirm, ErrorNote, Tag } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { useAction } from "../../web/use.ts";
import type { Draft } from "./shared.tsx";

type Review = NonNullable<Draft["review"]>;
type Comment = Review["comments"][number];
export type Stop = Draft["stops"][number];
const AREAS: Record<Stop["area"], string> = { legal: "a legal topic", tax: "a tax topic", medical: "a medical topic", money: "advice about money" };
const GRADES = { must: { title: "Must", tone: "bad" }, should: { title: "Should", tone: "warn" }, small: { title: "Small", tone: "plain" } } as const;
const PASSES: Record<Comment["pass"], string> = { stop: "Stops the draft", filler: "Filler", machine: "Sounds like a machine", buyer: "A doubtful buyer" };
const short = (text: string) => (text.length > 160 ? `${text.slice(0, 157).trimEnd()}…` : text);

/** What didn't run, and why. Nothing here is left for the reader to guess. */
function gaps({ ai: { language, buyer } }: Review): string[] {
  const WHY = { off: "the AI is switched off here", limit: "this month's AI limit is used up", failed: "the AI didn't give an answer we could use" };
  if (language !== "ran" && language !== "no_buyer" && language === buyer) return [`Only the rules in code ran, because ${WHY[language]}. Nobody looked for repeated points, vague promises or a buyer's doubts.`];
  return [
    ...(language !== "ran" && language !== "no_buyer" ? [`Repeated points and quiet legal or medical topics weren't looked for, because ${WHY[language]}.`] : []),
    ...(buyer === "no_buyer" ? ["The doubtful buyer didn't read it. No approved fact in the Brain says who your buyers are."] : buyer !== "ran" ? [`The doubtful buyer didn't read it, because ${WHY[buyer]}.`] : []),
  ];
}

type Props = {
  draft: Draft; text: string; changed: boolean; stops: Stop[]; claims: number; checking: boolean;
  /** Saves first if something changed, and gives the draft as it is saved. */
  saved: () => Promise<Draft>; take: (next: Draft) => void;
  /** Only the comments are new. The text may hold changes that nobody saved yet. */
  onReview: (next: Draft["review"]) => void; onShow: (start: number, end: number) => void;
};
export function Review({ draft, text, changed, stops, claims, checking, saved, take, onReview, onShow }: Props) {
  const { workspace, say } = useSignedIn();
  const checkingIt = useAction(), deciding = useAction();
  const { review } = draft;
  const check = () => void checkingIt.run(async () => {
    const next = await call("reviewDraft", { params: { id: draft.id }, body: { mark: (await saved()).mark } });
    take(next);
    const open = next.review?.comments.filter((one) => one.status === "open").length ?? 0;
    say(open === 0 ? "Checked. No comments." : `Checked. ${plural(open, "comment")}.`);
  });
  const decide = (comment: Comment, status: Comment["status"]) => void deciding.run(async () => { onReview((await call("decideComment", { params: { id: draft.id, comment: comment.id }, body: { status } })).review); say(status === "open" ? "The comment is open again." : status === "fixed" ? "Marked as fixed." : "Set aside."); });
  const open = review?.comments.filter((one) => one.status === "open") ?? [], done = review?.comments.filter((one) => one.status !== "open") ?? [];
  const isOld = review !== null && (!review.current || changed);
  const item = (comment: Comment) => {
    const at = text.indexOf(comment.quote), quote = short(comment.quote);
    return (
      <li key={comment.id}>
        <p><Tag tone={GRADES[comment.grade].tone}>{GRADES[comment.grade].title}</Tag> {PASSES[comment.pass]}</p>
        <p><q>{quote}</q></p>
        <p className="muted">{comment.note}</p>
        <div className="actions">
          {at >= 0 ? <Button kind="quiet" label={`Show in the text: ${quote}`} onClick={() => onShow(at, at + comment.quote.length)}>Show</Button> : <span className="muted">These words aren't in the text any more.</span>}
          {comment.pass !== "stop" && (comment.status === "open"
            ? <><Button kind="quiet" busy={deciding.busy} label={`Fixed: ${quote}`} onClick={() => decide(comment, "fixed")}>Fixed</Button><Button kind="quiet" busy={deciding.busy} label={`Leave it as it is: ${quote}`} onClick={() => decide(comment, "dismissed")}>Leave it</Button></>
            : <Button kind="quiet" busy={deciding.busy} label={`Open again: ${quote}`} onClick={() => decide(comment, "open")}>Open again</Button>)}
        </div>
      </li>
    );
  };
  return (
    <>
      <SignOff draft={draft} changed={changed} stops={stops} claims={claims} checking={checking} saved={saved} take={take} text={text} onShow={onShow} />
      <section className="write-claims">
        <h3>Quality check</h3>
        <p className="muted">{review ? `Checked ${when(review.at, workspace.timeZone)}${review.by ? ` by ${review.by}` : ""}.` : "Looks for filler, for phrases that sound like a machine, and for what a doubtful buyer would ask."}</p>
        {isOld && <p><Tag tone="warn">For an earlier version</Tag> The text changed since. Check it again to see where it stands.</p>}
        {review && [...gaps(review), ...(review.leftOut ? ["Lines with a contact detail, or that are internal, didn't go to the AI."] : []), ...(review.more ? [`Only the first ${review.comments.length} comments are shown. Fix some, then check again.`] : [])].map((note) => <p key={note} className="muted">{note}</p>)}
        {checkingIt.failure && <ErrorNote failure={checkingIt.failure} />}
        {deciding.failure && <ErrorNote failure={deciding.failure} />}
        <div className="actions"><Button busy={checkingIt.busy} busyLabel="Checking…" onClick={check}>{changed ? "Save and check" : review ? "Check again" : "Check this draft"}</Button></div>
        <p role="status" className={checkingIt.busy ? "muted" : "hidden"}>{checkingIt.busy ? "Reading your draft. This can take a minute." : ""}</p>
        {review && open.length === 0 && <p>{done.length > 0 ? "Every comment is answered." : "No comments."} Read it yourself too.</p>}
        {open.length > 0 && <ul className="write-items">{open.map(item)}</ul>}
        {done.length > 0 && <details className="more"><summary>Answered ({done.length})</summary><ul className="write-items">{done.map(item)}</ul></details>}
      </section>
    </>
  );
}

function SignOff({ draft, changed, stops, claims, checking, saved, take, text, onShow }: Pick<Props, "draft" | "changed" | "stops" | "claims" | "checking" | "saved" | "take" | "text" | "onShow">) {
  const { workspace, say } = useSignedIn();
  const [open, setOpen] = useState(false);
  if (stops.length === 0) return null;
  const signed = changed ? null : draft.signedOff;
  const areas = [...new Set(stops.map((stop) => AREAS[stop.area]))].join(", ").replace(/, ([^,]*)$/, " and $1");
  return (
    <section className="write-claims">
      <h3>{signed ? "Signed off" : "Needs a sign-off"}</h3>
      <p className="muted">{signed ? `${signed.by ?? "Someone who left"} answers for this version, since ${when(signed.at, workspace.timeZone)}. An edit ends that.` : `It touches ${areas}. If that is wrong, it can hurt a reader, so a person has to answer for it.`}</p>
      <ul className="write-items">
        {stops.map((stop) => {
          const at = text.indexOf(stop.text);
          return <li key={`${stop.area} ${stop.text}`}><p><q>{short(stop.text)}</q></p>{at >= 0 && <Button kind="quiet" label={`Show in the text: ${short(stop.text)}`} onClick={() => onShow(at, at + stop.text.length)}>Show</Button>}</li>;
        })}
      </ul>
      {!signed && <div className="actions"><Button busy={checking} busyLabel="Checking your changes…" onClick={() => setOpen(true)}>Sign off this text</Button></div>}
      {open && (
        <Confirm title="Sign off this text?" yes="I answer for it" busyLabel="Signing off…" onClose={() => setOpen(false)} onYes={async () => { take(await call("signOffDraft", { params: { id: draft.id }, body: { mark: (await saved()).mark } })); say("Signed off."); }}>
          <p>Your name goes with this version, and into the activity log. We are not a lawyer, a doctor or an adviser, and neither is the AI.</p>
          {changed && <p>Your changes are saved first.</p>}
          {claims > 0 && <p>{plural(claims, "claim")} without a source still {claims === 1 ? "stops" : "stop"} this draft. A sign-off doesn't change that.</p>}
        </Confirm>
      )}
    </section>
  );
}

/** The server decides whether it may go out. What it says shows here. */
export function Export({ draft, saved }: { draft: Draft; saved: () => Promise<Draft> }) {
  const { busy, failure, run } = useAction();
  const get = (as: "md" | "txt") => void run(async () => { await saved(); await download("exportDraft", `draft.${as}`, { id: draft.id, as }); });
  return (
    <section>
      <h3>Take it with you</h3>
      <p className="muted">A clean file, without marks or comments. Groundroot doesn't publish.</p>
      {failure && <ErrorNote failure={failure} />}
      <div className="actions">
        <Button busy={busy} busyLabel="Downloading…" onClick={() => get("md")}>Download as Markdown</Button>
        <Button kind="quiet" busy={busy} busyLabel="Downloading…" onClick={() => get("txt")}>As plain text</Button>
      </div>
    </section>
  );
}
