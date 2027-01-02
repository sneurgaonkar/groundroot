import { createContext, use, useCallback, useMemo, useState } from "react";
import { Link } from "react-router";
import { MOST_PAGES, PAGE_KINDS } from "../../core/api/signals.ts";
import type { ScreenProps } from "../../core/module.ts";
import { Act } from "../../web/act.tsx";
import { ApiFailure, call } from "../../web/api.ts";
import { Field, Form, SelectField, TextAreaField } from "../../web/form.tsx";
import { day, days, plural, when } from "../../web/format.ts";
import { Icon, type IconName } from "../../web/icons.tsx";
import { Button, Confirm, Dialog, Empty, LateNote, Rows, Section, Tag } from "../../web/parts.tsx";
import { useCanOpen, useSignedIn } from "../../web/session.tsx";
import { Initial } from "../accounts/initial.tsx";
import { News } from "../accounts/news.tsx";
import { AnswersPage } from "./answers.tsx";
import { type Body as Any, changes, type ChangesBody as Body } from "./output.ts";

type Change = Body["changes"][number];
type Watched = Body["pages"][number];
type Kind = Watched["kind"];
const KINDS: Record<Kind, string> = { competitor: "Competitor", partner: "Partner", own: "Our own page", other: "Something else" };
const SIGNS: Record<Kind, IconName> = { competitor: "signals", partner: "crm", own: "home", other: "website" };

const FIRST_NEWS = 4;

type Page = { body: Body; done: (message: string) => Promise<void> };
const PageContext = createContext<Page | null>(null);
function usePage(): Page {
  const page = use(PageContext);
  if (!page) throw new Error("usePage needs the Signals page above it");
  return page;
}

export default function Screen({ body }: ScreenProps<Any>) {
  return "page" in body ? <AnswersPage body={body} /> : <Signals body={body} />;
}

function Signals({ body: first }: { body: Body }) {
  const { say } = useSignedIn();
  const [body, setBody] = useState(first);
  const [old, setOld] = useState(false);
  const [adding, setAdding] = useState(false);
  /** Whatever was changed is saved by now, so a failure here only means that the page is out of date. */
  const reread = useCallback(async () => {
    try {
      setBody(changes.parse((await call("module", { params: { name: "signals" } })).body));
      setOld(false);
    } catch (error) {
      if (!(error instanceof ApiFailure)) throw error;
      setOld(true);
    }
  }, []);
  const done = useCallback(async (message: string) => { say(message); await reread(); }, [say, reread]);
  const page = useMemo(() => ({ body, done }), [body, done]);
  const { canEdit, pages, accounts, news } = body;
  const add = <Button kind="main" onClick={() => setAdding(true)}>Watch a page</Button>;
  const nothing = pages.length === 0 && accounts.active.length === 0 && accounts.hidden.length === 0 && news.items.length === 0 && !news.watching;
  return (
    <PageContext value={page}>
      {old && <LateNote title="This may be out of date.">Your change is saved, but we couldn't get the newest version of this page. <Button onClick={() => void reread()}>Try again</Button></LateNote>}
      {canEdit && !nothing && <div className="actions tools">{add}</div>}
      {nothing && (
        <Empty icon="signals" title="No signals yet" action={canEdit && add}>
          {canEdit ? "Pick a public page, such as a competitor's prices. We look at it once a day and show you what changed." : "Once an owner or editor watches a web page and shares what changed, you'll find it here."}
        </Empty>
      )}
      {pages.length > 0 ? <div className="columns"><div><Changes /></div><div><CompaniesNews /><Accounts /><div className="watched"><Pages /></div></div></div> : <><CompaniesNews /><Accounts /></>}
      {adding && <AddPage onClose={() => setAdding(false)} />}
    </PageContext>
  );
}

const AI_NOTE = {
  off: "The AI is switched off, so changes show without a one-line summary.",
  limit: "The AI limit is used up, so new changes show without a one-line summary.",
} as const;

function Changes() {
  const { body: { changes, canEdit, ai } } = usePage();
  const open = changes.filter((change) => change.status !== "dismissed");
  const away = changes.filter((change) => change.status === "dismissed");
  return (
    <Section open title="What changed on the pages" note={canEdit ? "Only you and other editors see a change until someone shares it." : "Changes that someone on your team shared."}>
      {open.length === 0 ? <p className="quiet-card">{canEdit ? "Nothing new. We check the pages every morning." : "Nothing shared yet."}</p> : <ul className="feed">{open.map((change) => <li key={change.id}><ChangeCard change={change} /></li>)}</ul>}
      {ai && ai !== "on" && <p className="muted">{AI_NOTE[ai]}</p>}
      {away.length > 0 && <details className="more"><summary>Show {away.length} dismissed</summary><ul className="feed">{away.map((change) => <li key={change.id}><ChangeCard change={change} /></li>)}</ul></details>}
    </Section>
  );
}

const nameOf = ({ title, url }: Pick<Watched, "title" | "url">): string => title ?? url.replace(/^https:\/\/(www\.)?/, "").replace(/\/$/, "");

/** The sample's page isn't on the web, so it has no link. */
const Out = ({ of }: { of: Pick<Watched, "title" | "url" | "sample"> }) => of.sample ? nameOf(of) : <a href={of.url} target="_blank" rel="noopener noreferrer">{nameOf(of)}<span className="hidden"> (opens a new tab)</span></a>;

function ChangeCard({ change }: { change: Change }) {
  const { workspace } = useSignedIn();
  const { body: { canEdit }, done } = usePage();
  const [drafting, setDrafting] = useState(false);
  const name = nameOf(change);
  const about = `${name}, ${when(change.at, workspace.timeZone)}`;
  const settle = (to: Change["status"], said: string) => async () => { await call("settleSignal", { params: { id: change.id }, body: { to } }); await done(said); };
  return (
    <article className="signal">
      <header className="signal-head">
        <span className="tile small"><Icon name={SIGNS[change.kind]} size={16} /></span>
        <div>
          <h3><Out of={change} /></h3>
          <p className="muted">{KINDS[change.kind]}, seen {when(change.at, workspace.timeZone)}</p>
        </div>
        {change.status === "approved" && <Tag tone="good">{change.sharedBy ? `Shared by ${change.sharedBy}` : "Shared"}</Tag>}
        {change.status === "draft" && canEdit && <Tag>Not shared</Tag>}
      </header>
      {change.summary && <div className="told"><p>{change.summary}</p><p className="muted">Written by AI from the lines below.</p></div>}
      <div className="diff">
        <Lines title="New on the page" lines={change.added} kind="ins" />
        <Lines title="Gone from the page" lines={change.removed} kind="del" />
      </div>
      {change.more > 0 && <p className="muted">{plural(change.more, "more line")} changed. Open the page to see all of it.</p>}
      {canEdit && (
        <div className="actions">
          {change.status === "draft" && <Act name="Share with the team" about={about} kind="plain" busy="Sharing…" run={settle("approved", "Shared. Readers see it now.")} />}
          {change.status === "approved" && <Act name="Stop sharing" about={about} kind="plain" busy="Changing…" run={settle("draft", "Readers don't see it any more.")} />}
          {change.kind === "competitor" && change.status !== "dismissed" && <Button label={`Add to Brain: ${about}`} onClick={() => setDrafting(true)}>Add to Brain</Button>}
          {change.status === "dismissed" ? <Act name="Bring back" about={about} busy="Bringing back…" run={settle("draft", "It's back on the list.")} /> : <Act name="Dismiss" about={about} busy="Dismissing…" run={settle("dismissed", "Dismissed. You can bring it back below.")} />}
        </div>
      )}
      {drafting && <DraftFact change={change} onClose={() => setDrafting(false)} />}
    </article>
  );
}

/** <ins> and <del> say to a screen reader what the marks say to the eye. */
function Lines({ title, lines, kind: Mark }: { title: string; lines: string[]; kind: "ins" | "del" }) {
  if (lines.length === 0) return null;
  return <div className="lines"><h4>{title}</h4><ul>{lines.map((line, i) => <li key={i}><Mark>{line}</Mark></li>)}</ul></div>;
}

function DraftFact({ change, onClose }: { change: Change; onClose: () => void }) {
  const { done } = usePage();
  // A fact stands alone in Brain, so it says whose page this is.
  const start = `${nameOf(change)}: ${change.summary ?? change.added[0] ?? `no longer says "${change.removed[0]}"`}`.slice(0, 500);
  return (
    <Dialog title="Add to Brain" onClose={onClose}>
      <Form submit="Add the draft" busyLabel="Adding…" onCancel={onClose} onSubmit={async (read) => {
        const { added } = await call("draftFromSignal", { params: { id: change.id }, body: { statement: read("statement") } });
        onClose();
        await done(added ? "The draft is in Brain. Someone approves it there." : "Brain already has this fact with the same words.");
      }}>
        <p>Say what your team should know about this competitor. It goes to Brain as a draft, with the page as its source.</p>
        <TextAreaField name="statement" label="The fact" rows={4} defaultValue={start} />
      </Form>
    </Dialog>
  );
}

/** From the lists under Accounts that an owner turned news on for. */
function CompaniesNews() {
  const canOpen = useCanOpen();
  const { body: { news: { watching, items }, canEdit }, done } = usePage();
  const [all, setAll] = useState(false);
  if (!watching && items.length === 0) return null;
  const open = items.filter((item) => !item.dismissed), away = items.filter((item) => item.dismissed);
  const rows = (some: typeof items) => <ul className="feed">{some.map((item) => <li key={item.id}><News item={item} company={item.company} canEdit={canEdit} onChanged={done} /></li>)}</ul>;
  return (
    <Section title="News from companies on your lists" note={<>What they published about themselves, found in the last 30 days.{canOpen("accounts") && <> <Link to="/m/accounts/lists">Open your lists</Link></>}</>}>
      {open.length === 0 ? <p className="muted">Nothing new. Each company gets a visit about once a week.</p> : rows(all ? open : open.slice(0, FIRST_NEWS))}
      {!all && open.length > FIRST_NEWS && <p><Button onClick={() => setAll(true)}>Show all news</Button></p>}
      {away.length > 0 && <details className="more"><summary>Show {away.length} dismissed</summary>{rows(away)}</details>}
    </Section>
  );
}

const ROW_NAMES = { lead: "Lead", call: "Call", meeting: "Meeting", deal: "Deal" } as const;
function Accounts() {
  const { workspace } = useSignedIn();
  const canOpen = useCanOpen();
  const { body: { accounts: { period, notes, active, hidden }, canEdit }, done } = usePage();
  if (active.length + hidden.length + notes.length === 0 && !period) return null;
  return (
    <Section title="Companies that got active" note={<>{period && <>{days(period)}. </>}A company is listed with at least 5 leads, calls, meetings or deal updates in 7 days, 3 times its usual week, and more than in any of the 8 weeks before.</>}>
      {active.length > 0 ? (
        <ul className="active">
          {active.map((account) => (
            <li key={account.id}>
              <article>
                <header className="signal-head"><Initial of={account.name} /><div><h3>{canOpen("accounts") ? <Link to={`/m/accounts?${new URLSearchParams({ company: account.id })}`}>{account.name}</Link> : account.name}</h3></div></header>
                <p>{account.why}</p>
                <details className="more"><summary>Show what's behind it<span className="hidden">: {account.name}</span></summary>
                  <Rows empty="" items={account.rows.map((row, i) => ({ id: String(i), title: row.title, detail: row.kind === "deal" ? ROW_NAMES.deal : undefined, aside: day(row.on) }))} />
                  {account.count > account.rows.length && <p className="muted">And {account.count - account.rows.length} more.</p>}
                </details>
                {canEdit && <div className="actions"><Act name="Hide for 30 days" about={account.name} busy="Hiding…" run={async () => { await call("hideAccount", { params: { id: account.id }, body: { hidden: true } }); await done(`${account.name} is hidden for 30 days.`); }} /></div>}
              </article>
            </li>
          ))}
        </ul>
      ) : period && <p className="muted">No company stands out right now.</p>}
      {notes.length > 0 && <ul className="notes">{notes.map((note) => <li key={note}>{note}</li>)}</ul>}
      {hidden.length > 0 && (
        <details className="more"><summary>Show {hidden.length} hidden</summary>
          <Rows empty="" items={hidden.map(({ id, name, until }) => ({ id, title: name, detail: `Hidden until ${when(until, workspace.timeZone)}`, aside: <Act name="Show again" about={name} busy="Changing…" run={async () => { await call("hideAccount", { params: { id }, body: { hidden: false } }); await done(`${name} can be listed again.`); }} /> }))} />
        </details>
      )}
    </Section>
  );
}

function Pages() {
  const { workspace } = useSignedIn();
  const { body: { pages, canEdit }, done } = usePage();
  const [removing, setRemoving] = useState<Watched | null>(null);
  const state = (page: Watched): string => {
    const seen = page.lastSeenAt ? `Last read ${when(page.lastSeenAt, workspace.timeZone)}.` : "Not read yet.";
    if (page.state === "refused") return `This page asks programs not to visit, so we leave it alone. ${seen}`;
    if (page.flagged) return `We couldn't read it ${page.misses} times in a row. Open it to see if it moved. ${seen}`;
    if (page.state === "failed") return `The last try didn't work. We try again tomorrow. ${seen}`;
    return seen;
  };
  const check = (page: Watched) => async () => {
    const { state: now, changed } = await call("checkPage", { params: { id: page.id } });
    await done(now === "refused" ? "The page asks programs not to visit, so we left it alone." : now === "failed" ? "We couldn't read the page. We try again tomorrow." : changed ? "Something changed. It's on the list above." : "Nothing changed since the last look.");
  };
  return (
    <Section title="Pages you watch" note={`Up to ${MOST_PAGES} public pages, read once a day. We follow each website's rules for automated visits.`}>
      <Rows empty="" items={pages.map((page) => ({
        id: page.id, icon: SIGNS[page.kind], title: <Out of={page} />, detail: <>{KINDS[page.kind]}{page.sample && ", from the sample"}. {state(page)}</>,
        aside: <>
          {page.state === "refused" ? <Tag tone="warn">Left alone</Tag> : page.flagged ? <Tag tone="bad">Can't be read</Tag> : null}
          {canEdit && !page.sample && <Act name={page.state === "refused" ? "Ask again" : "Check now"} about={nameOf(page)} busy="Reading…" run={check(page)} />}
          {canEdit && <Button kind="quiet" label={`Stop watching: ${nameOf(page)}`} onClick={() => setRemoving(page)}>Stop watching</Button>}
        </>,
      }))} />
      {removing && (
        <Confirm title="Stop watching this page?" yes="Stop watching" busyLabel="Stopping…" danger onClose={() => setRemoving(null)} onYes={async () => { await call("removePage", { params: { id: removing.id } }); await done("We don't watch it any more."); }}>
          <p>{nameOf(removing)}</p>
          <p>Its saved text and every change we noted on it are deleted. Facts you added to Brain stay.</p>
        </Confirm>
      )}
    </Section>
  );
}

function AddPage({ onClose }: { onClose: () => void }) {
  const { done } = usePage();
  return (
    <Dialog title="Watch a page" onClose={onClose}>
      <Form submit="Watch it" busyLabel="Reading the page…" onCancel={onClose} onSubmit={async (read) => {
        await call("addPage", { body: { address: read("address"), kind: read("kind") as (typeof PAGE_KINDS)[number] } });
        onClose();
        await done("We read the page. From tomorrow on you'll see what changes.");
      }}>
        <Field name="address" label="Address of the page" inputMode="url" autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="https://" hint="A public page that opens without signing in, such as a page with prices." />
        <SelectField name="kind" label="Whose page is it?" value="competitor" options={PAGE_KINDS.map((value) => ({ value, label: KINDS[value] }))} />
      </Form>
    </Dialog>
  );
}
