// One month. Weeks are a grid of bars on a wide screen and a plain list on a
// phone, or for anyone who asks for the list.
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { day } from "../../web/format.ts";
import { Button, Rows, Section, Tag } from "../../web/parts.tsx";
import { usePage } from "./shared.tsx";
import { type Bar, inMonth, isMonth, monthAfter, monthName, monthOf, STATUS, weeksOf, when } from "./words.ts";

const weekday = (date: string) => new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));

export function Calendar() {
  const { body: { campaigns, today, weekStartsOn } } = usePage();
  const [query] = useSearchParams();
  const [list, setList] = useState(false);
  const asked = query.get("month");
  const month = isMonth(asked) ? asked : monthOf(today);
  const weeks = weeksOf(month, weekStartsOn, campaigns);
  const own = inMonth(month, campaigns);
  const undated = campaigns.filter((campaign) => campaign.status === "planned" && !campaign.startsOn).length;
  return (
    <Section title="Calendar" note="Pick a campaign to open it.">
      <div className="month-head">
        <h3 aria-live="polite">{monthName(month)}</h3>
        <nav aria-label="Month" className="month-nav">
          <Link to={`?month=${monthAfter(month, -1)}`} className="button plain" preventScrollReset>Previous month</Link>
          {month !== monthOf(today) && <Link to="?" className="button plain" preventScrollReset>This month</Link>}
          <Link to={`?month=${monthAfter(month, 1)}`} className="button plain" preventScrollReset>Next month</Link>
        </nav>
        <div className="month-switch"><Button kind="quiet" onClick={() => setList(!list)}>{list ? "Show as a calendar" : "Show as a list"}</Button></div>
      </div>
      <div className={list ? "month as-list" : "month"}>
        <div className="month-grid">
          <div className="week-names" aria-hidden="true">{weeks[0]!.days.map((date) => <span key={date}>{weekday(date)}</span>)}</div>
          <ol>
            {weeks.map(({ days, bars }) => (
              <li key={days[0]} className="week">
                <p className="hidden">Week of {day(days[0]!)}{bars.length === 0 ? ": no campaigns" : ""}</p>
                <div className="week-days" aria-hidden="true">{days.map((date) => <span key={date} className={date === today ? "today" : monthOf(date) !== month ? "outside" : undefined}>{Number(date.slice(8))}</span>)}</div>
                {bars.length > 0 && <ul className="bars">{bars.map((bar) => <WeekBar key={bar.campaign.id} bar={bar} />)}</ul>}
              </li>
            ))}
          </ol>
        </div>
        <div className="month-list">
          <Rows empty="No campaign in this month." items={own.map((campaign) => ({ id: campaign.id, title: <Link to={`?campaign=${campaign.id}`}>{campaign.name}</Link>, detail: `${campaign.channel}. ${when(campaign)}`, aside: <Tag tone={STATUS[campaign.status][0]}>{STATUS[campaign.status][1]}</Tag> }))} />
        </div>
      </div>
      {undated > 0 && <p className="muted">{undated === 1 ? "One planned campaign has" : `${undated} planned campaigns have`} no first day yet, so {undated === 1 ? "it isn't" : "they aren't"} in the calendar.</p>}
    </Section>
  );
}

function WeekBar({ bar: { campaign, from, to, begins, ends } }: { bar: Bar }) {
  const { status } = campaign;
  // The status is in words too, for anyone who can't tell the bars apart.
  const said = status === "running" ? "" : ` (${STATUS[status][1].toLowerCase()})`;
  return (
    <li className={`from-${from} to-${to}`}>
      <Link to={`?campaign=${campaign.id}`} className={["week-bar", status, begins && "begins", ends && "ends"].filter(Boolean).join(" ")} aria-label={`${campaign.name}, ${STATUS[status][1].toLowerCase()}, ${when(campaign)}`} title={`${campaign.name}${said}`}>
        {campaign.name}{said}
      </Link>
    </li>
  );
}
