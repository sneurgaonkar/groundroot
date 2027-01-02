// What companies on a list published about themselves: one piece of news, all
// of one company, and the switch on a list's page.
import { useState } from "react";
import { Link } from "react-router";
import type { Returns } from "../../core/contract.ts";
import { PAGES_A_NIGHT, type NewsKind, type NewsView } from "../../core/api/news.ts";
import { Act } from "../../web/act.tsx";
import { call } from "../../web/api.ts";
import { day, plural } from "../../web/format.ts";
import { Icon, type IconName } from "../../web/icons.tsx";
import { Button, Confirm, Section, Tag } from "../../web/parts.tsx";
import { useCanOpen, useSignedIn } from "../../web/session.tsx";

const SIGNS: Record<NewsKind, IconName> = { funding: "deal", product: "product", place: "accounts", hiring: "lead", tool: "crm", merger: "links" };
const list = (words: readonly string[]) => new Intl.ListFormat("en-US").format(words);
const siteOf = (url: string) => new URL(url).hostname.replace(/^www\./, "");

/** Each piece says when, where and in which words. The sample's pages aren't on the web, so they have no link. */
export function News({ item, company, canEdit, onChanged }: { item: NewsView; company?: { id: string; name: string }; canEdit: boolean; onChanged: (said: string) => Promise<void> }) {
  const canOpen = useCanOpen();
  const about = company ? `${item.title}, ${company.name}` : item.title;
  const settle = (dismissed: boolean) => async () => { await call("dismissNews", { params: { id: item.id }, body: { dismissed } }); await onChanged(dismissed ? "Dismissed. It won't come back by itself." : "It's back on the list."); };
  return (
    <article className="signal" id={`news-${item.id}`} tabIndex={-1}>
      <header className="signal-head">
        <span className="tile small"><Icon name={SIGNS[item.kind]} size={16} /></span>
        <div>
          <h3>{company ? <>{canOpen("accounts") ? <Link to={`/m/accounts?${new URLSearchParams({ company: company.id })}`}>{company.name}</Link> : company.name}: {item.title}</> : item.title}</h3>
          <p className="muted">{item.dayFrom === "page" ? day(item.day) : `First seen ${day(item.day)}`}, {item.sample ? siteOf(item.url) : <a href={item.url} target="_blank" rel="noopener noreferrer">{siteOf(item.url)}<span className="hidden"> (opens a new tab)</span></a>}</p>
        </div>
      </header>
      <blockquote className="news-says">{item.sentence}</blockquote>
      {canEdit && <div className="actions">{item.dismissed ? <Act name="Bring back" about={about} busy="Bringing back…" run={settle(false)} /> : <Act name="Dismiss" about={about} busy="Dismissing…" run={settle(true)} />}</div>}
    </article>
  );
}

/** On a company's page. Nothing at all for a company that nobody looks at. */
export function CompanyNews({ view: { watched, last, items }, canEdit, reload }: { view: Returns<"account">["news"]; canEdit: boolean; reload: () => Promise<void> }) {
  const { say } = useSignedIn();
  if (!watched && items.length === 0) return null;
  const seen = !last ? "Nobody has looked yet. Groundroot visits its website in one of the next nights."
    : last.state === "refused" ? "Its website asks programs not to visit, so we leave it alone."
      : last.state === "failed" ? `We couldn't read its website on ${day(last.on)}. We try again a week later.`
        : last.state === "unclear" ? `We read its website on ${day(last.on)}, but the AI gave no usable answer. We try again a week later.`
          : `Last looked ${day(last.on)}.${last.left.length > 0 ? ` It asks programs not to visit its ${list(last.left)} page, so we left that alone.` : ""}`;
  return (
    <Section title="In the news" note={`What it published about itself, word for word.${watched ? "" : " It isn't on a list with news turned on any more."}`}>
      {items.length > 0 ? <ul className="feed">{items.map((item) => <li key={item.id}><News item={item} canEdit={canEdit} onChanged={async (said) => { say(said); await reload(); }} /></li>)}</ul> : <p>Nothing new in the last 90 days that we could find.</p>}
      {watched && <p className="muted">{seen}</p>}
    </Section>
  );
}

const AI_NOTE = { off: "The AI is switched off, and without it we can't tell news from the rest. So we visit nobody until it's on again.", limit: "The AI limit is used up. The visits go on when there is room again." } as const;

/** On a list's page. Only an owner can turn it. */
export function NewsSwitch({ id, view, reload }: { id: string; view: Returns<"accountList">["news"]; reload: () => Promise<void> }) {
  const { say } = useSignedIn();
  const [asking, setAsking] = useState(false);
  const turn = async (on: boolean) => { await call("watchAccountList", { params: { id }, body: { on } }); say(on ? "News is on. The first visits are tonight." : "News is off. What was found stays."); await reload(); };
  const { on, canSwitch, ai, looked, waiting, found, refused, failed, noWebsite, notes } = view;
  const all = [
    ...(on && ai && ai !== "on" ? [AI_NOTE[ai]] : []),
    ...(on && refused.length > 0 ? [`Left alone, because their website asks programs not to visit: ${list(refused)}.`] : []),
    ...(on && failed.length > 0 ? [`Couldn't be read, and tried again a week later: ${list(failed)}.`] : []),
    ...(on && noWebsite.length > 0 ? [`No website in your CRM: ${list(noWebsite)}. Fill it in there, and it gets its turn after the next sync.`] : []),
    ...notes,
  ];
  return (
    <Section title="News about these companies" note={on ? `${looked} looked at, ${waiting} waiting for a first visit. ${found === "1" ? "1 piece" : `${found} pieces`} of news found.` : undefined}>
      <p>{on ? <><Tag tone="good">On</Tag> Once a week, Groundroot reads</> : "Groundroot can read"} the news and careers pages of each company here and {on ? "keeps" : "keep"} what the company says about new money, products, places, jobs and mergers. {on ? "You see it on the company's page, in its brief and in Signals." : canSwitch ? "It's off until you turn it on." : "It's off. Only an owner can turn it on."}</p>
      {canSwitch && <p>{on ? <Act name="Turn news off" about="this list" busy="Turning it off…" run={() => turn(false)} /> : <Button onClick={() => setAsking(true)}>Turn news on</Button>}</p>}
      {all.length > 0 && <ul className="notes">{all.map((note) => <li key={note}>{note}</li>)}</ul>}
      {asking && (
        <Confirm title="Look for news about these companies?" yes="Turn it on" busyLabel="Turning it on…" onClose={() => setAsking(false)} onYes={async () => { await turn(true); setAsking(false); }}>
          <p>Groundroot will visit the public websites of the companies on this list, and of each one that your team adds later.</p>
          <ul className="notes">
            <li>Only pages that allow programs, and {plural(PAGES_A_NIGHT, "page")} a night at most for all lists together.</li>
            <li>It never signs in, and uses no search engine.</li>
            <li>Sentences that could be news go to the AI, inside your AI limit. Names of people are left out.</li>
          </ul>
        </Confirm>
      )}
    </Section>
  );
}
