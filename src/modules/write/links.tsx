// Internal links: places on your own pages where a link would help. Groundroot
// only points at words that are there. A person adds the link on the website.
import { createContext, Fragment, use, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PER_PAGE, PER_TARGET } from "../../core/api/links.ts";
import { Act } from "../../web/act.tsx";
import { ApiFailure, call, download } from "../../web/api.ts";
import { plural, when } from "../../web/format.ts";
import { Button, Empty, ErrorNote, LateNote, Section, Tag } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { asFailure } from "../../web/use.ts";
import { links, type LinksBody } from "./output.ts";

type Link = LinksBody["links"][number];
type Page = { body: LinksBody; done: (message: string) => Promise<void> };
const PageContext = createContext<Page | null>(null);
function usePage(): Page {
  const page = use(PageContext);
  if (!page) throw new Error("usePage needs the Internal links page above it");
  return page;
}

export function LinksPage({ body: first }: { body: LinksBody }) {
  const { say } = useSignedIn();
  const [body, setBody] = useState(first);
  const [old, setOld] = useState(false);
  const read = useCallback(async () => {
    try {
      setBody(links.parse((await call("subPage", { params: { name: "write", page: "links" } })).body));
      setOld(false);
    } catch (error) {
      if (!(error instanceof ApiFailure)) throw error;
      setOld(true);
    }
  }, []);
  const page = useMemo(() => ({ body, done: async (message: string) => { say(message); await read(); } }), [body, say, read]);
  const of = (state: Link["state"]) => body.links.filter((one) => one.state === state);
  const open = of("open"), approved = of("approved"), rejected = of("rejected");
  return (
    <PageContext value={page}>
      {old && <LateNote title="This may be out of date.">We couldn't get the newest version of this page. A change you made is saved. <Button onClick={() => void read()}>Try again</Button></LateNote>}
      {body.sample && body.links.length > 0 && <p className="note" role="note"><Tag>Sample</Tag> These pages and links are made up. They go away once Groundroot knows the pages of your own website.</p>}
      {body.canEdit && !body.sample && <Look reread={read} />}
      {body.sample && body.canEdit && <p className="muted">To look at your own website, an owner picks it for Search Console under Connections. Without Search Console, approve a public fact named <code>company.website</code> in Brain. The list of its pages is read the night after.</p>}
      {body.links.length === 0 && <Empty title={body.canEdit ? "No links suggested yet" : "No approved links yet"}>{!body.canEdit ? "Once an owner or editor approves a suggested link, you'll see it here." : body.round.startedAt === null ? "Groundroot reads your pages and shows where a link to another of them would help. It never writes a word: it only picks some that are there." : "Nothing fit so far. That is fine if your pages link to each other already."}</Empty>}
      {open.length > 0 && (
        <Section open title="Would a link help here?" note={`Say yes to what a visitor would want to open. At most ${PER_PAGE} links on one page and ${PER_TARGET} to the same page, counting those you approved.`}>
          <Links list={open} />
        </Section>
      )}
      {approved.length > 0 && (
        <Section open title="Approved" note="Add these on your website yourself. Groundroot can't change it. When it reads the page again, it sees whether the link is there." aside={body.canEdit && <Download />}>
          <Links list={approved} />
        </Section>
      )}
      {rejected.length > 0 && <details className="more"><summary>Show {plural(rejected.length, "link")} you said no to</summary><Links list={rejected} /></details>}
    </PageContext>
  );
}

const nameOf = (page: Link["from"]): string => page.title ?? pathOf(page.url);
const pathOf = (url: string): string => (URL.canParse(url) ? new URL(url).pathname : url);
function Links({ list }: { list: Link[] }) {
  return <ul className="link-cards">{list.map((one) => <li key={one.id}><Suggestion link={one} /></li>)}</ul>;
}

/** A page of your own website. The sample's lead nowhere. */
function PageLink({ page }: { page: Link["from"] }) {
  const { body: { sample } } = usePage();
  return sample || !page.url.startsWith("https://") ? <strong>{nameOf(page)}</strong>
    : <a href={page.url} target="_blank" rel="noopener noreferrer">{nameOf(page)}<span className="hidden"> (opens a new tab)</span></a>;
}

function Suggestion({ link }: { link: Link }) {
  const { workspace } = useSignedIn();
  const { body: { canEdit }, done } = usePage();
  const at = link.sentence.indexOf(link.phrase), about = `"${link.phrase}" to ${nameOf(link.to)}`;
  const decide = (to: Link["state"], said: string) => async () => { await call("decideLink", { params: { id: link.id }, body: { to } }); await done(said); };
  return (
    <article className="sheet suggestion">
      <p className="muted">On <PageLink page={link.from} /></p>
      <blockquote>{at < 0 ? link.sentence : <>{link.sentence.slice(0, at)}<mark className="link-words">{link.phrase}</mark>{link.sentence.slice(at + link.phrase.length)}</>}</blockquote>
      <p className="link-to">Link to <PageLink page={link.to} /> {link.to.title && <span className="muted">{pathOf(link.to.url)}</span>}</p>
      {link.onSite === "there" && <p><Tag tone="good">On your website</Tag></p>}
      {link.onSite === "gone" && <p><Tag tone="warn">The page changed</Tag> These words aren't on it any more, or they lead somewhere else. If the link isn't needed any more, say no.</p>}
      {link.state !== "open" && link.at && <p className="muted">{link.by ? `Decided by ${link.by}` : "Decided"}, {when(link.at, workspace.timeZone)}</p>}
      {canEdit && <div className="actions">
        {link.state === "open" && <Act name="Approve" about={about} kind="plain" busy="Saving…" run={decide("approved", "Approved. Now add it on your website.")} />}
        {link.state !== "rejected" && <Act name="No" about={about} busy="Saving…" run={decide("rejected", "It isn't suggested again.")} />}
        {link.state !== "open" && <Act name="Decide again" about={about} busy="Changing…" run={decide("open", "It's open again.")} />}
      </div>}
    </article>
  );
}

function Download() {
  return <Act name="Download as CSV" about="the approved links" kind="plain" busy="Preparing the file…" run={() => download("exportLinks", "groundroot-internal-links.csv")} />;
}

/** Looks at a few pages for each call, until none is left or somebody leaves. */
function Look({ reread }: { reread: () => Promise<void> }) {
  const { workspace } = useSignedIn();
  const { body: { ai, round } } = usePage();
  const [now, setNow] = useState<{ looked: number; found: number; left: number | null } | null>(null);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [end, setEnd] = useState("");
  const stop = useRef(false);
  useEffect(() => { stop.current = false; return () => { stop.current = true; }; }, []);
  const look = async () => {
    let sum = { looked: 0, found: 0, left: null as number | null };
    stop.current = false;
    setFailure(null); setEnd(""); setNow(sum);
    try {
      for (let start = true; !stop.current; start = false) {
        const { looked, found, left } = await call("lookForLinks", { body: { start } });
        sum = { looked: sum.looked + looked, found: sum.found + found, left };
        setNow(sum);
        if (left === 0 || looked === 0) break;
      }
      setEnd(`${plural(sum.looked, "page")} looked at, ${plural(sum.found, "new link")} suggested.${sum.left ? ` ${plural(sum.left, "page")} left. They are looked at in the mornings, or when you go on.` : ""}`);
    } catch (error) {
      setFailure(asFailure(error));
    }
    setNow(null);
    await reread();
  };
  const going = round.startedAt !== null && round.left > 0;
  const missed = [
    round.failed > 0 && `${plural(round.failed, "page")} couldn't be read.`,
    round.refused > 0 && `${plural(round.refused, "page")} asked programs to stay away.`,
    round.unanswered > 0 && `For ${plural(round.unanswered, "page")} the AI gave no usable answer.`,
    round.cut > 0 && `${plural(round.cut, "page is", "pages are")} so long that we read only the beginning.`,
    round.later > 0 && round.startedAt !== null && `${plural(round.later, "page doesn't", "pages don't")} fit into this round and ${round.later === 1 ? "comes" : "come"} first in the next.`,
    round.untitled > 0 && `${plural(round.untitled, "page isn't", "pages aren't")} known by title yet, so no link leads there so far. That sorts itself out within some nights.`,
  ].filter((line) => line !== false);
  return (
    <Section title="Your website" note={round.startedAt === null ? `Groundroot knows ${plural(round.pages, "page")}. After your first look it looks again once a month.` : `Last round: ${when(round.startedAt, workspace.timeZone)}. ${round.done} of ${plural(round.pages, "page")} looked at. A new round starts by itself once a month.`}>
      {ai === "on" ? <div className="actions">
        <Button kind="main" busy={now !== null} busyLabel="Looking…" onClick={() => void look()}>{going ? "Go on looking" : round.startedAt === null ? "Look for links" : "Look again"}</Button>
        {now !== null && <Button onClick={() => { stop.current = true; setEnd("Stopping after these pages."); }}>Stop</Button>}
      </div> : <p className="muted">{ai === "limit" ? "This month's AI limit is used up, so no more pages are looked at until next month." : "This needs the AI, which is switched off here. An owner decides about it in Cloudflare."}</p>}
      <p className="muted" role="status">{now ? `${plural(now.looked, "page")} looked at so far, ${plural(now.found, "new link")}.${now.left ? ` ${now.left} to go.` : ""} You can leave this page.` : end}</p>
      {failure && <ErrorNote failure={failure} />}
      {missed.length > 0 && <p className="muted">{missed.map((line) => <Fragment key={line}>{line} </Fragment>)}</p>}
    </Section>
  );
}
