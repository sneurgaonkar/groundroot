// Where an approved review can go: the team's chat, and private links. The leadership summary has the same links.
import { useId, useRef, useState } from "react";
import { Link } from "react-router";
import { chatNames, NO_CHAT, type ChatTool } from "../../core/chat.ts";
import { call } from "../../web/api.ts";
import { CheckField, Form } from "../../web/form.tsx";
import { dayOf, when } from "../../web/format.ts";
import { Button, Confirm, Dialog, ErrorNote, Rows, Section } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { useAction } from "../../web/use.ts";
import type { Review } from "./edit.tsx";
import type { Body } from "./output.ts";

type Work = NonNullable<Body["work"]>;
type Done = (message: string) => Promise<void>;
export const chatSaid = (chat: readonly ChatTool[]) => ({ off: "", morning: ` It is in the next morning message in ${chatNames(chat)}.`, sent: ` The short version was sent to ${chatNames(chat)}.`, failed: ` ${chatNames(chat, "or")} didn't take it. See why below.`, unsure: ` ${chatNames(chat, "or")} didn't answer in time. Look in the channel.` });

export function ChatPart({ slack: { on, connected }, isOwner, review, done }: { slack: Work["slack"]; isOwner: boolean; review: Review | null; done: Done }) {
  const flip = useAction();
  const send = useAction();
  const id = useId();
  const sent = review?.work?.slack;
  const { workspace: { chat } } = useSignedIn();
  const where = chatNames(chat);
  return (
    <Section title={where} note="Posts the summary and up to five lines once a review is approved. Never a customer's name, a quote or a deal.">
      <div className="row-aside">
        {isOwner ? (
          <button type="button" role="switch" className="switch" aria-checked={on} aria-labelledby={id} aria-disabled={flip.busy || undefined} onClick={flip.busy ? undefined : () => void flip.run(async () => {
            await call("reviewToSlack", { body: { on: !on } });
            await done(on ? `Reviews no longer go to ${where}.` : `Approved reviews go to ${where} from now on.`);
          })}><span className="knob" aria-hidden="true" />{flip.busy ? "Saving…" : on ? "On" : "Off"}</button>
        ) : <strong>{on ? "On" : "Off"}</strong>}
        <span id={id}>Send approved reviews to {where}</span>
      </div>
      {flip.failure && <ErrorNote failure={flip.failure} />}
      {!connected && <p className="muted">{NO_CHAT}. {isOwner ? <Link to="/m/connections">Connect one under Connections</Link> : "An owner can connect one."}</p>}
      {sent && <p>{sent.what}</p>}
      {sent?.canSend && review && (
        <div><Button busy={send.busy} busyLabel="Sending…" onClick={() => void send.run(async () => {
          const { slack } = await call("sendReview", { params: { id: review.id } });
          await done(slack === "sent" ? `The short version was sent to ${where}.` : slack === "off" ? "Nothing was sent, because it is already on its way or there." : `Not done.${chatSaid(chat)[slack]}`);
        })}>Send it to {where}</Button></div>
      )}
      {send.failure && <ErrorNote failure={send.failure} />}
    </Section>
  );
}

type Links = NonNullable<Review["work"]>["links"];
type Made = { url: string; expiresAt: string };
/** `thing` is what a link opens: "review" or "summary". */
type LinksProps = { thing: string; links: Links; isOwner: boolean; make: (showNames: boolean) => Promise<Made>; end: (id: string) => Promise<unknown>; done: Done };
export function LinksPart({ thing, links, isOwner, make, end, done }: LinksProps) {
  const { workspace } = useSignedIn();
  const [open, setOpen] = useState<"make" | (typeof links)[number] | null>(null);
  return (
    <Section title="Private links" note={`For someone without an account, such as a board member. A link opens this one ${thing} and nothing else.`}>
      <Rows empty="No link is active." items={links.map((link) => ({
        id: link.id, title: `Made on ${dayOf(link.createdAt, workspace.timeZone)}`, detail: `${link.showNames ? "Shows customer names" : "Customer names are hidden"}. Works until ${when(link.expiresAt, workspace.timeZone)}.`,
        aside: <Button kind="quiet" label={`End it: the link made on ${dayOf(link.createdAt, workspace.timeZone)}`} onClick={() => setOpen(link)}>End it</Button>,
      }))} />
      <div><Button onClick={() => setOpen("make")}>Make a private link</Button></div>
      {open === "make" && <MakeLink thing={thing} make={make} isOwner={isOwner} done={done} onClose={() => setOpen(null)} />}
      {open !== null && open !== "make" && (
        <Confirm title="End this link?" yes="End it" busyLabel="Ending it…" danger onClose={() => setOpen(null)} onYes={async () => {
          await end(open.id);
          await done("That link no longer opens.");
        }}><p>Whoever has it can't open the {thing} anymore. This can't be undone, but you can make a new link.</p></Confirm>
      )}
    </Section>
  );
}

function MakeLink({ thing, make, isOwner, done, onClose }: Pick<LinksProps, "thing" | "make" | "isOwner" | "done"> & { onClose: () => void }) {
  const { workspace } = useSignedIn();
  const [link, setLink] = useState<Made | null>(null);
  const [note, setNote] = useState("");
  const box = useRef<HTMLInputElement>(null);
  const id = useId();
  if (!link) {
    return (
      <Dialog key="form" title="Make a private link?" onClose={onClose}>
        <Form submit="Make the link" busyLabel="Making the link…" onCancel={onClose} onSubmit={async (read) => {
          setLink(await make(read("names") === "yes"));
          await done("The link is ready.");
        }}>
          <p>Anyone who has the link can read this {thing}, without an account, for 14 days. You can end it sooner.{thing === "review" && " Only quotes that are cleared for use outside are in it."}</p>
          {isOwner
            ? <CheckField name="names" label="Show customer names" checked={false} hint="Without this, companies, people and addresses we know are replaced, also inside sentences. Read it through this link once before you send it: a nickname could still give someone away." />
            : <p>Customer names are hidden. Only an owner can make a link that shows them. Read the review through the link once before you send it: a nickname could still give someone away.</p>}
        </Form>
      </Dialog>
    );
  }
  const url = new URL(link.url, location.origin).href;
  const copy = async () => {
    box.current?.select();
    try {
      await navigator.clipboard.writeText(url);
      setNote("Copied.");
    } catch {
      setNote("Your browser didn't allow copying. The link is selected, so press Ctrl+C, or Command+C on a Mac.");
    }
  };
  return (
    <Dialog key="link" title="Send this link yourself" onClose={onClose}>
      <div className="stack">
        <div className="field">
          <label htmlFor={id}>Private link</label>
          <div className="with-button">
            <input ref={box} id={id} type="text" readOnly value={url} onFocus={(event) => event.currentTarget.select()} aria-describedby={`${id}-hint`} />
            <Button kind="main" onClick={() => void copy()}>Copy</Button>
          </div>
          <p id={`${id}-hint`} className="hint">Works until {when(link.expiresAt, workspace.timeZone)}. We can't show it again after you close this.</p>
          <p role="status">{note}</p>
        </div>
        <div className="actions"><Button onClick={onClose}>Done</Button></div>
      </div>
    </Dialog>
  );
}
