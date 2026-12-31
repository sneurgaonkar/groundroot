// Pages that were launched together: the list, and one group in full.
import { type ReactNode, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { call } from "../../web/api.ts";
import { Detail, List } from "../../web/behind.tsx";
import { day, dayOf, number, plural } from "../../web/format.ts";
import { Button, Confirm, Empty, Load, Rows, Section, Tag } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { useLoad } from "../../web/use.ts";
import { type Body, output } from "./output.ts";

type Groups = Extract<Body, { page: "groups" }>;
type Group = NonNullable<Groups["group"]>;
type Decision = NonNullable<Group["decision"]>["kind"];

const BACK = "/m/reports/groups";
const DECIDED: Record<Decision, string> = { continue: "Continue", pause: "Paused", stop: "Stopped" };
const CHOICES: { to: Decision; label: string; title: string; text: string }[] = [
  { to: "continue", label: "Continue", title: "Continue with this group?", text: "Groundroot notes it, and goes on checking these pages." },
  { to: "pause", label: "Pause", title: "Pause this group?", text: "Groundroot notes it, and goes on checking the pages that are online. Nothing on your website changes: hold back the next pages there." },
  { to: "stop", label: "Stop", title: "Stop with this group?", text: "Groundroot notes it, and stops asking Google about these pages. Nothing on your website changes: whether they stay online is up to you." },
];
const known = (value: number | null): string => (value === null ? "–" : number(value));
const share = (value: number): string => `${number(Math.round(value * 100))}%`;
const each = (value: number): string => value.toLocaleString("en-US", { maximumFractionDigits: 1 });

export function GroupsPage({ first }: { first: Groups }) {
  const [query] = useSearchParams();
  const id = query.get("group");
  if (id === null) return <All body={first} />;
  return <One key={id} id={id} first={first.group?.id === id ? first.group : null} queue={first.queue} />;
}

function All({ body: { groups, queue } }: { body: Groups }) {
  const { isOwner } = useSignedIn();
  if (groups.length === 0) return (
    <Empty icon="page" title="No page groups yet" action={isOwner && <Link className="button main" to="/settings#page-groups">Add a page group</Link>}>
      A page group follows pages that you launch together, such as one page for each kind of customer. {isOwner ? "Name them and set your rule before the launch." : "An owner can add one in Settings."}
    </Empty>
  );
  return (
    <>
      <Section title="Launched together" aside={isOwner && <Link to="/settings#page-groups">Add or change a page group</Link>}><Rows empty="" items={groups.map((group) => ({
        id: group.id, icon: "page", title: <Link to={`?group=${encodeURIComponent(group.id)}`}>{group.name}</Link>, detail: group.main,
        aside: <>{group.sample && <Tag>Sample</Tag>}Launch: {day(group.launchedOn)}</>,
      }))} /></Section>
      <Section title="Checks of Google's index"><p>{queue}</p></Section>
    </>
  );
}

function One({ id, first, queue }: { id: string; first: Group | null; queue: string }) {
  // What the page came with is shown at once. A group picked later is asked for, and so is one that changed.
  const [shown, setShown] = useState(first);
  const reread = async () => setShown((output.parse((await call("subPage", { params: { name: "reports", page: "groups" }, query: { group: id } })).body) as Groups).group);
  return shown ? <Report group={shown} queue={queue} reread={reread} /> : <Fetch id={id} queue={queue} />;
}

function Fetch({ id, queue }: { id: string; queue: string }) {
  const page = useLoad("subPage", { params: { name: "reports", page: "groups" }, query: { group: id } });
  return (
    <Load from={page} name="this page group">
      {({ body }) => {
        const { group } = output.parse(body) as Groups;
        return group ? <Report group={group} queue={queue} reread={page.reload} /> : (
          <Empty icon="page" title="That page group isn't here any more" action={<Link className="button main" to={BACK}>See all page groups</Link>}>Someone may have deleted it, or the address is wrong.</Empty>
        );
      }}
    </Load>
  );
}

function Report({ group, queue, reread }: { group: Group; queue: string; reread: () => Promise<unknown> }) {
  const { numbers } = group;
  return (
    <Detail title={group.name} back={BACK} to="all page groups">
      <div className="group-main">
        <p className="report-main">{group.main}</p>
        <p className="muted">{group.sample && <><Tag>Sample</Tag> </>}{group.covers}. Launch: {day(group.launchedOn)}.</p>
      </div>
      {numbers.pages === 0 ? <Rule group={group} reread={reread} /> : (
        <>
          <ul className="cards report-numbers">
            {([["In Google's index", `${number(numbers.indexed)} of ${number(numbers.pages)}`, numbers.checked < numbers.pages ? `${number(numbers.pages - numbers.checked)} not known yet.` : "All of them are checked."],
              ["Clicks from Google", known(numbers.clicks), "Since the launch."], ["Views in Google", known(numbers.views), "Since the launch."], ["Visits that started there", known(numbers.visits), "Since the launch."],
            ] as const).map(([title, value, text]) => <li key={title}><article className="card"><h2 className="card-title">{title}</h2><p className="card-value">{value}</p><p className="muted">{text}</p></article></li>)}
          </ul>
          <div className="columns">
          <Rule group={group} reread={reread} />
          <Section title="Google's index" note={queue}>
            <Rows empty="" items={group.states.map(({ id, title, text, count }) => ({ id, title, detail: text, aside: plural(count, "page") }))} />
          </Section>
          </div>
          <Waves group={group} />
          <Section title="Page by page" note={group.more > 0 ? `The first ${number(group.pages.length)}. ${number(group.more)} more aren't shown.` : "What isn't in the index comes first."}>
            <Table label="Page by page" head={["Page", "In Google's index?", "Online since", "Clicks", "Views"]} rows={group.pages.map((page) => ({ key: page.url, first: <a href={page.url} target="_blank" rel="noreferrer">{page.title}<span className="hidden"> (opens in a new tab)</span></a>, rest: [page.state, day(page.on), known(page.clicks), known(page.views)] }))} />
          </Section>
        </>
      )}
      {group.notes.length > 0 && <Section title="Good to know"><List notes={group.notes} /></Section>}
    </Detail>
  );
}

const STATE = { met: ["good", "Met"], not_met: ["bad", "Not met"], unknown: ["plain", "Not known yet"] } as const;
const RULED = { met: "good", not_met: "bad", unknown: "level" } as const;
function Rule({ group: { id, name, rule, decision, mayDecide }, reread }: { group: Group; reread: () => Promise<unknown> }) {
  const { workspace, say } = useSignedIn();
  const [asking, setAsking] = useState<(typeof CHOICES)[number] | null>(null);
  const note = !rule ? undefined : rule.fixedOn ? `Set before the launch. These are the numbers of ${day(rule.fixedOn)}, when its time was over.` : rule.state === "ahead" ? `It counts on ${day(rule.decideOn)}, and can be changed until the launch.` : rule.state === "early" ? `Set before the launch. It counts on ${day(rule.decideOn)}, so this is only how it stands now.` : "Set before the launch. Its time is over.";
  return (
    <Section title="Go on or stop?" note={note}>
      {rule ? <Rows empty="" items={rule.checks.map((check) => ({ id: check.id, icon: rule.state === "ahead" ? undefined : RULED[check.state], title: check.title, detail: `${rule.fixedOn ? "Then" : "Now"}: ${check.now}`, aside: rule.state === "ahead" ? "Not launched yet" : <Tag tone={STATE[check.state][0]}>{STATE[check.state][1]}</Tag> }))} /> : <p>No rule was set before the launch, so there is nothing to hold these numbers against.</p>}
      {decision && <p>Decided: <strong>{DECIDED[decision.kind]}</strong>, by {decision.by ?? "someone who has left"} on {dayOf(decision.at, workspace.timeZone)}.</p>}
      {mayDecide && (
        <>
          <p className="muted">The rule only advises. You decide.</p>
          <div className="actions">{CHOICES.filter((one) => one.to !== decision?.kind).map((one) => <Button key={one.to} onClick={() => setAsking(one)}>{one.label}</Button>)}</div>
        </>
      )}
      {asking && (
        <Confirm title={asking.title} yes={asking.label} busyLabel="Saving…" onClose={() => setAsking(null)} onYes={async () => {
          await call("decidePageGroup", { params: { id }, body: { decision: asking.to } });
          await reread();
          say(`Your decision about "${name}" is noted.`);
        }}><p>{asking.text}</p></Confirm>
      )}
    </Section>
  );
}

function Waves({ group: { waves, usual } }: { group: Group }) {
  const early = (first: Group["usual"]) => (first ? [share(first.seen), each(first.clicks), each(first.views)] : ["–", "–", "–"]);
  return (
    <Section title="By launch wave" note="Pages that went online in the same week. The first week is each page's first whole one, so that waves can be compared fairly.">
      <Table label="By launch wave" head={["Week of", "Pages", "In the index", "Seen in the first week", "Clicks a page, first week", "Views a page, first week", "Clicks so far"]} rows={[
        ...waves.map((wave) => ({ key: wave.week, first: day(wave.week), rest: [number(wave.pages), number(wave.indexed), ...early(wave.first), known(wave.clicks)] })),
        ...(usual ? [{ key: "usual", first: "Your other new pages", rest: [number(usual.pages), "–", ...early(usual), "–"], sum: true }] : []),
      ]} />
    </Section>
  );
}

function Table({ label, head, rows }: { label: string; head: string[]; rows: { key: string; first: ReactNode; rest: string[]; sum?: boolean }[] }) {
  return (
    <div className="scroll" tabIndex={0} role="group" aria-label={label}>
      <table className="table report-table">
        <thead><tr>{head.map((title, i) => <th key={title} scope="col" className={i > 0 ? "num" : undefined}>{title}</th>)}</tr></thead>
        <tbody>{rows.map((row) => <tr key={row.key} className={row.sum ? "sum" : undefined}><th scope="row">{row.first}</th>{row.rest.map((value, i) => <td key={head[i + 1]} className="num">{value}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}
