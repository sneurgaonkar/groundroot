// The list of someone's own chats: open one, rename it or delete it.
import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import type { Returns } from "../../core/contract.ts";
import { call } from "../../web/api.ts";
import { Field, Form } from "../../web/form.tsx";
import { plural, when } from "../../web/format.ts";
import { Button, Confirm, Dialog, ErrorNote, Load, Section } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { useAction, type Loaded } from "../../web/use.ts";

type Page = Returns<"chats">;
type Chat = Page["chats"][number];

/** On Ask's own page a chat has an address. Beside another page it has none, so it is a button. */
type Going = { go: (id: string | null) => void; linked: boolean };
export function ToChat({ id, go, linked, className, current, children }: Going & { id: string | null; className?: string; current?: boolean; children: ReactNode }) {
  return linked
    ? <Link className={className} to={id ? `/m/ask?${new URLSearchParams({ chat: id })}` : "/m/ask"} aria-current={current || undefined}>{children}</Link>
    : <button type="button" className={className ?? "as-link"} aria-current={current || undefined} onClick={() => go(id)}>{children}</button>;
}

/** `open` is the chat on the screen. `onGone` hears of a deleted one, and `onNamed` of a new name. */
export function Chats({ from, open, onGone, onNamed, ...going }: Going & { from: Loaded<Page>; open: string | null; onGone: (id: string) => void; onNamed: (id: string, title: string) => void }) {
  return (
    <Section id="chats" title="Your chats">
      <Load from={from} name="your chats" rows={3}>
        {(first) => first.chats.length === 0 ? <p className="muted">No chats yet. Ask something, and it is kept here so that you can go on later.</p> : <List key={JSON.stringify(first)} first={first} open={open} reload={from.reload} onGone={onGone} onNamed={onNamed} {...going} />}
      </Load>
      {from.data && <p className="muted">Only you can open these in Groundroot. An owner can't either. A chat is deleted {plural(from.data.keepDays, "day")} after its last question.</p>}
    </Section>
  );
}

function List({ first, open, reload, onGone, onNamed, ...going }: Going & { first: Page; open: string | null; reload: () => Promise<void>; onGone: (id: string) => void; onNamed: (id: string, title: string) => void }) {
  const [pages, setPages] = useState([first]);
  const more = useAction();
  const before = pages.at(-1)!.before;
  return (
    <>
      <ul className="chats">
        {pages.flatMap(({ chats }) => chats).map((chat) => <One key={chat.id} chat={chat} open={chat.id === open} onGone={() => { onGone(chat.id); void reload(); }} onNamed={(title) => { onNamed(chat.id, title); void reload(); }} {...going} />)}
      </ul>
      {more.failure && <ErrorNote failure={more.failure} />}
      {before && <Button busy={more.busy} busyLabel="Loading…" onClick={() => void more.run(async () => { const next = await call("chats", { query: { before } }); setPages((old) => [...old, next]); })}>Show older chats</Button>}
    </>
  );
}

function One({ chat: { id, title, lastAt }, open, onGone, onNamed, ...going }: Going & { chat: Chat; open: boolean; onGone: () => void; onNamed: (title: string) => void }) {
  const { workspace, say } = useSignedIn();
  const [asking, setAsking] = useState<"name" | "delete" | null>(null);
  const close = () => setAsking(null);
  return (
    <li>
      <span className="chat-name"><ToChat id={id} current={open} {...going}>{title}</ToChat> <span className="muted">{when(lastAt, workspace.timeZone)}</span></span>
      <span className="chat-does">
        <Button kind="quiet" label={`Rename the chat: ${title}`} onClick={() => setAsking("name")}>Rename</Button>
        <Button kind="quiet" label={`Delete the chat: ${title}`} onClick={() => setAsking("delete")}>Delete</Button>
      </span>
      {asking === "name" && (
        <Dialog title="Rename this chat" onClose={close}>
          <Form submit="Save the name" busyLabel="Saving…" onCancel={close} onSubmit={async (read) => { const name = read("title").trim(); await call("renameChat", { params: { id }, body: { title: name } }); say("The chat has a new name."); close(); onNamed(name); }}>
            <Field name="title" label="Name" defaultValue={title} maxLength={80} autoComplete="off" />
          </Form>
        </Dialog>
      )}
      {asking === "delete" && (
        <Confirm title="Delete this chat?" yes="Delete it" busyLabel="Deleting…" danger onClose={close} onYes={async () => { await call("deleteChat", { params: { id } }); say("The chat is deleted."); onGone(); }}>
          <p>{title}</p>
          <p>Its questions and answers go for good. Answers you saved from it stay.</p>
        </Confirm>
      )}
    </li>
  );
}
