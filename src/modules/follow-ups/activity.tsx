// Your own weeks, and for an owner the team's together. No page shows a colleague's.
import { Link } from "react-router";
import type { Returns } from "../../core/contract.ts";
import { day, when } from "../../web/format.ts";
import { Empty, LateNote, Load, Section } from "../../web/parts.tsx";
import { useCanOpen, useSignedIn } from "../../web/session.tsx";
import { useLoad } from "../../web/use.ts";
import { TrendLine } from "../numbers/charts.tsx";
import { kindsInWords } from "./words.ts";

type Own = Returns<"ownActivity">;
type Team = Returns<"teamActivity">;
type Kind = Own["kinds"][number]["kind"];
const TITLES = { email: "Emails sent", call: "Calls", meeting: "Meetings", won: "Deals won" } as const;
const knownOf = (kinds: Own["kinds"]): Kind[] => kinds.filter((one) => one.state === "ok").map((one) => one.kind);

export function Activity({ own: came, team }: { own: Own | null; team: Team | null }) {
  const { isOwner } = useSignedIn();
  const own = useLoad("ownActivity", undefined, undefined, true, came);
  return <><Load from={own} name="your activity">{(data) => <Mine data={data} />}</Load>{isOwner && <TeamPart came={team} />}</>;
}

function Mine({ data }: { data: Own }) {
  const { isOwner, workspace } = useSignedIn();
  const { linked, kinds, weeks, late, through } = data;
  if (linked !== "yes") {
    return linked === "chosen" ? (
      <Empty icon="crm" title="Your email in the CRM is a different one">An owner's own activity shows only when the email in the CRM is the one you sign in with. Otherwise an owner could pick a colleague's name and see their weeks. Change the email in your CRM, and this fills in after the next sync.</Empty>
    ) : (
      <Empty icon="crm" title="We don't know yet who you are in the CRM">
        Your activity is what the CRM owner with your email address did, and there is none. {isOwner ? "Check that the email in your CRM is the one you sign in with." : "Ask an owner of this workspace to link you to your name in the CRM, under Follow-ups, Who is who."}
      </Empty>
    );
  }
  const known = knownOf(kinds);
  const shown = [...known, "won" as const];
  // The last one is this week, which isn't over.
  const last = weeks.at(-2)!, before = weeks.at(-3)!;
  return (
    <>
      {late && through && <LateNote title="Some of this may be out of date.">Your CRM last told us everything on {when(through, workspace.timeZone)}.</LateNote>}
      <Missing kinds={kinds} />
      <Section open title="Last week" note={`The week of ${day(last.weekStart)}, and the weeks before it. Only you can see this page's numbers about you.`}>
        <div className="cards">
          {shown.map((kind) => (
            <article key={kind} className="card">
              <h3>{TITLES[kind]}</h3>
              <p className="card-value">{last[kind]}</p>
              <p className="muted">{before[kind]} the week before</p>
              <TrendLine card={{ currency: null, definition: { unit: "count" }, trend: weeks.slice(0, -1).map((week) => ({ weekStart: week.weekStart, value: week[kind], complete: week.complete })) }} />
            </article>
          ))}
        </div>
      </Section>
      <Section title="Week by week" note="Emails that your calendar or an automatic reply sent don't count. A meeting counts once, and not if it was canceled.">
        <Weeks name="Your weeks" titles={shown} rows={weeks.map((week) => ({ ...week, note: week.complete ? null : "so far" }))} none="–" />
      </Section>
    </>
  );
}

function Missing({ kinds }: Pick<Own, "kinds">) {
  const canOpen = useCanOpen();
  const { isOwner } = useSignedIn();
  const reading = kinds.filter((one) => one.state === "reading").map((one) => one.kind);
  const off = kinds.filter((one) => one.state === "off" || one.state === "none").map((one) => one.kind);
  return (
    <>
      {reading.length > 0 && <p className="note">Your {kindsInWords(reading)} are still coming in from the CRM. The first time can take a few hours.</p>}
      {off.length > 0 && <p className="note">Your CRM doesn't share {kindsInWords(off)} with Groundroot, so they aren't here. {isOwner && canOpen("connections") ? <Link to="/m/connections">Choose what to copy</Link> : "An owner can change that in Connections."}</p>}
    </>
  );
}

function TeamPart({ came }: { came: Team | null }) {
  const loaded = useLoad("teamActivity", undefined, undefined, true, came);
  return <Load from={loaded} name="the team's activity">{(data) => <TeamWeeks data={data} />}</Load>;
}
function TeamWeeks({ data: { least, kinds, weeks } }: { data: Team }) {
  const known = knownOf(kinds);
  const isEmpty = weeks.every((week) => known.every((kind) => week[kind] === null));
  return (
    <Section title="The whole team" note={`Totals of finished weeks, for owners. There are no names, and no total where fewer than ${least} people did something, because it would point at one of them.`}>
      {known.length === 0 ? <p className="muted">Your CRM doesn't share activity with Groundroot yet.</p> : isEmpty ? <p className="muted">In none of the last weeks did {least} or more people have activity in the CRM, so there is no total to show.</p> : <Weeks name="The team's weeks" titles={known} rows={weeks.map((week) => ({ ...week, note: null }))} none="Too few people" />}
    </Section>
  );
}

type Line = { weekStart: string; note: string | null } & Partial<Record<keyof typeof TITLES, number | null>>;
function Weeks({ name, titles, rows, none }: { name: string; titles: (keyof typeof TITLES)[]; rows: Line[]; none: string }) {
  return (
    <div className="scroll" tabIndex={0} role="region" aria-label={name}>
      <table className="table">
        <thead><tr><th scope="col">Week of</th>{titles.map((kind) => <th key={kind} scope="col" className="num">{TITLES[kind]}</th>)}</tr></thead>
        <tbody>{[...rows].reverse().map((week) => <tr key={week.weekStart}><th scope="row">{day(week.weekStart)}{week.note && ` (${week.note})`}</th>{titles.map((kind) => <td key={kind} className="num">{week[kind] ?? <span className="muted">{none}</span>}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}
