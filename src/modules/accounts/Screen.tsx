// The list of companies, one company, or the briefs of one day. The address
// says which, so that each can be linked to and "Back" works.
import { useId, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import type { Returns } from "../../core/contract.ts";
import type { ScreenProps } from "../../core/module.ts";
import { dayOf, plural, when } from "../../web/format.ts";
import { Icon } from "../../web/icons.tsx";
import { Empty, LateNote, Load, Section, Tag } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { useLoad } from "../../web/use.ts";
import { Account } from "./account.tsx";
import { Briefs } from "./briefs.tsx";
import { Customers, RenewalBrief, Ways } from "./customers.tsx";
import { Initial } from "./initial.tsx";
import { Lists } from "./lists.tsx";
import type { Body } from "./output.ts";
import { Plan } from "./plan.tsx";
import { longDay } from "./words.ts";

type Page = Returns<"accounts">;

export default function Screen({ page, body }: ScreenProps<Body>) {
  return page === "lists" ? <Lists came={body.lists} /> : <Companies body={body} />;
}

function Companies({ body }: { body: Body }) {
  const [query] = useSearchParams();
  const { person } = useSignedIn();
  const company = query.get("company"), day = query.get("day"), plan = query.get("plan"), renewal = query.get("renewal");
  if (company && plan) {
    if (person.role === "reader") return <Empty icon="deal" title="Plans are for owners and editors" action={<Link className="button plain" to={`/m/accounts?${new URLSearchParams({ company })}`}>See the company</Link>}>They quote calls, and hold what your team says about a competitor.</Empty>;
    return <Plan key={plan} deal={plan} company={company} />;
  }
  if (company) return <Account key={company} id={company} calendar={body.calendar} />;
  if (day) {
    if (person.role === "reader") return <Empty icon="calendar" title="Briefs are for owners and editors" action={<Link className="button plain" to="/m/accounts">See all accounts</Link>}>They name the guests and quote calls. Everything else about a company is on its page.</Empty>;
    return <Briefs key={day} day={day} calendar={body.calendar} />;
  }
  if (renewal) {
    if (person.role === "reader") return <Empty icon="calendar" title="Briefs are for owners and editors" action={<Link className="button plain" to={`/m/accounts?${new URLSearchParams({ company: renewal })}`}>See the company</Link>}>They quote calls. Everything else about a customer is on its page.</Empty>;
    return <RenewalBrief key={renewal} id={renewal} />;
  }
  if (query.get("customers")) return <Customers />;
  const search = query.get("search")?.trim() ?? "", page = Math.max(1, Number.parseInt(query.get("page") ?? "1", 10) || 1);
  return (
    <>
      <Ways on="companies" />
      {body.briefs && <Next briefs={body.briefs} />}
      <CalendarNote state={body.calendar} />
      <Section title="Companies" note="A meeting coming up is first, then open deals, then recent calls." aside={<Search now={search} />}>
        {body.list && search === "" && page === 1 ? <List found={body.list} search="" /> : <Found search={search} page={page} />}
      </Section>
    </>
  );
}

/** The one main button: tomorrow's briefs, or the next ones there are. */
function Next({ briefs: { today, tomorrow, next } }: { briefs: NonNullable<Body["briefs"]> }) {
  const main = tomorrow.meetings > 0 ? { day: tomorrow.day, text: "Open tomorrow's briefs" } : today.meetings > 0 ? { day: today.day, text: "Open today's briefs" } : next ? { day: next, text: `Open the briefs for ${longDay(next)}` } : null;
  if (!main) return null;
  const [soon, on] = tomorrow.meetings > 0 ? [tomorrow.meetings, "tomorrow"] : [today.meetings, "today"];
  return (
    <div className="strip next-briefs">
      <span className="tile"><Icon name="calendar" size={20} /></span>
      <div className="strip-text">
        <p className="row-title">{soon > 0 ? `${plural(soon, "meeting")} ${on}` : "Your next meetings"}</p>
        <p className="muted">{tomorrow.meetings > 0 ? "Briefs are written at 6 PM the day before, and checked again in the morning." : "Nothing tomorrow with a company we know."}</p>
      </div>
      <div className="actions">
        {tomorrow.meetings > 0 && today.meetings > 0 && <Link className="button plain" to={`/m/accounts?day=${today.day}`}>Today's briefs</Link>}
        <Link className="button main" to={`/m/accounts?day=${main.day}`}>{main.text}</Link>
      </div>
    </div>
  );
}

export function CalendarNote({ state }: { state: Body["calendar"] }) {
  const { isOwner, modules } = useSignedIn();
  const to = modules.some((module) => module.name === "connections" && module.enabled) ? "/m/connections" : null;
  const help = (words: string) => (isOwner && to ? <Link to={to}>{words}</Link> : "An owner can fix this in Connections.");
  if (state === "ok") return null;
  if (state === "none") return <LateNote title="No calendar is connected.">Meetings and their briefs show up here once there is one. {help("Connect a calendar")}</LateNote>;
  if (state === "late") return <LateNote title="The calendar hasn't been read for over a day.">A new or moved meeting may be missing here. {help("See what's wrong in Connections")}</LateNote>;
  return <LateNote title="The uploaded calendar file is over a week old.">New meetings aren't in it. {help("Upload a newer one")}</LateNote>;
}

function Search({ now }: { now: string }) {
  const navigate = useNavigate();
  const id = useId();
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const typed = String(new FormData(event.currentTarget).get("search")).trim();
    void navigate(typed ? `/m/accounts?${new URLSearchParams({ search: typed })}` : "/m/accounts");
  };
  return (
    <form role="search" aria-label="Companies" key={now} onSubmit={submit} className="look-up">
      <Icon name="search" size={16} />
      <label className="hidden" htmlFor={id}>Find a company</label>
      <input id={id} name="search" type="search" placeholder="Find a company" defaultValue={now} maxLength={100} autoComplete="off" />
      <button type="submit" className="button plain">Find</button>
    </form>
  );
}

function Found({ search, page }: { search: string; page: number }) {
  const found = useLoad("accounts", { query: { ...(search && { search }), page } });
  return <Load from={found} name="the companies">{(data) => <List found={data} search={search} />}</Load>;
}

function List({ found: { accounts, page, more }, search }: { found: Page; search: string }) {
  const { workspace } = useSignedIn();
  const to = (next: number) => `/m/accounts?${new URLSearchParams({ ...(search && { search }), ...(next > 1 && { page: String(next) }) })}`;
  return (
    <>
      {search && <p role="status" className="muted">{accounts.length === 0 ? `No company matches “${search}”.` : `Companies that match “${search}”.`} <Link to="/m/accounts">Show all</Link></p>}
      {accounts.length === 0 && !search && <p className="muted">There are no companies on this page. <Link to="/m/accounts">Go to the first one</Link></p>}
      {accounts.length > 0 && (
        <div className="listing">
          <div className="listing-head" aria-hidden="true"><span>Company</span><span>Next meeting</span><span>Open deal</span><span>Last call</span></div>
          <ul>
            {accounts.map((one) => (
              <li key={one.id}>
                <div className="listing-name">
                  <Initial of={one.name} />
                  <div>
                    <Link className="row-title" to={`/m/accounts?${new URLSearchParams({ company: one.id })}`}>{one.name}</Link>
                    {one.domain && <span className="muted under">{one.domain}</span>}
                  </div>
                </div>
                {one.nextMeeting ? <p><span className="cell-label">Meeting </span>{when(one.nextMeeting, workspace.timeZone)}</p> : <None />}
                {one.deal ? <p><span className="cell-label">Open deal: </span><Tag tone="strong">{one.deal.stage}</Tag>{one.deal.value && <><span className="hidden">, </span> <strong>{one.deal.value}</strong></>}{one.deal.others > 0 && <span className="muted"> and {one.deal.others} more</span>}</p> : <None />}
                {one.lastCall ? <p><span className="cell-label">Last call: </span>{dayOf(one.lastCall, workspace.timeZone)}</p> : <None />}
              </li>
            ))}
          </ul>
        </div>
      )}
      {(page > 1 || more) && (
        <nav className="pager" aria-label="Pages of companies">
          {page > 1 && <Link className="button plain" to={to(page - 1)}>Previous page</Link>}
          <span className="muted">Page {page}</span>
          {more && <Link className="button plain" to={to(page + 1)}>Next page</Link>}
        </nav>
      )}
    </>
  );
}
/** Nothing to say in this column. On a phone, where there are no columns, it isn't there. */
const None = () => <p className="none" aria-hidden="true">–</p>;
