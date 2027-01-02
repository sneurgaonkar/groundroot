import { Fragment, useCallback, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import type { ScreenProps } from "../../core/module.ts";
import { Act } from "../../web/act.tsx";
import { ApiFailure, call } from "../../web/api.ts";
import { day, number, plural, words } from "../../web/format.ts";
import { Icon } from "../../web/icons.tsx";
import { Button, Confirm, Empty, LateNote, Rows, Section, Tag } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { Calendar } from "./calendar.tsx";
import { Detail } from "./detail.tsx";
import { ChangeForm, kindName, PlanForm } from "./forms.tsx";
import { EventPage } from "./event.tsx";
import { ListPage } from "./list.tsx";
import { type Body, output } from "./output.ts";
import { OutreachPage } from "./outreach.tsx";
import { Report } from "./report.tsx";
import { PageContext, usePage } from "./shared.tsx";
import { type Campaign, isDue, money, signOf, type Status, when } from "./words.ts";

/** Pages of one campaign, behind its own. */
const VIEWS = [{ name: "report", Page: Report }, { name: "list", Page: ListPage }, { name: "outreach", Page: OutreachPage }, { name: "event", Page: EventPage }];

export default function Screen({ body: first }: ScreenProps<Body>) {
  const { say } = useSignedIn();
  const [query] = useSearchParams();
  const navigate = useNavigate();
  const [body, setBody] = useState(first);
  const [old, setOld] = useState(false);
  const [open, setOpen] = useState<"campaign" | "change" | null>(null);
  /** Whatever was changed is saved by now, so a failure here only means that the page is out of date. */
  const reread = useCallback(async () => {
    try {
      setBody(output.parse((await call("module", { params: { name: "campaigns" } })).body));
      setOld(false);
    } catch (error) {
      if (!(error instanceof ApiFailure)) throw error;
      setOld(true);
    }
  }, []);
  const done = useCallback(async (message: string) => { say(message); await reread(); }, [say, reread]);
  const page = useMemo(() => ({ body, done, reread }), [body, done, reread]);
  const asked = query.get("campaign");
  const picked = asked === null ? undefined : body.campaigns.find((campaign) => campaign.id === asked);
  const view = VIEWS.find(({ name }) => name === query.get("view"));
  const empty = body.campaigns.length + body.unplanned.length === 0;
  const add = <Button kind="main" onClick={() => setOpen("campaign")}>Add a campaign</Button>;
  return (
    <PageContext value={page}>
      {old && <LateNote title="This may be out of date.">Your change is saved, but we couldn't get the newest version of this page. <Button onClick={() => void reread()}>Try again</Button></LateNote>}
      {picked && view ? <view.Page key={picked.id} campaign={picked} /> : picked ? <Detail key={picked.id} campaign={picked} /> : asked !== null ? (
        <Empty icon="campaigns" title="That campaign isn't here any more" action={<Link className="button main" to="/m/campaigns">See all campaigns</Link>}>Someone may have deleted it, or the address is wrong.</Empty>
      ) : (
        <>
          {body.canEdit && !empty && <div className="actions tools">{add}<Button onClick={() => setOpen("change")}>Note a change</Button></div>}
          {empty ? (
            <Empty icon="campaigns" title="No campaigns yet" action={body.canEdit && <div className="actions">{add}<Button onClick={() => setOpen("change")}>Note a change</Button></div>}>
              {body.canEdit ? "Plan one here to get tagged links, a launch list and, once it runs, what it brought in." : "Once an owner or editor plans one, you'll find it here."}
            </Empty>
          ) : <Lists />}
          <div className="columns pair">
            <div>{!empty && <><Unplanned /><Ended /></>}</div>
            <div><Changes /></div>
          </div>
        </>
      )}
      {open === "campaign" && <PlanForm onClose={() => setOpen(null)} onAdded={(id) => void navigate(`/m/campaigns?campaign=${id}`)} />}
      {open === "change" && <ChangeForm onClose={() => setOpen(null)} />}
    </PageContext>
  );
}

const GROUPS: { status: Status; title: string }[] = [{ status: "running", title: "Running now" }, { status: "planned", title: "Coming up" }, { status: "paused", title: "Paused" }];

function Lists() {
  const { body: { campaigns } } = usePage();
  return (
    <>
      {GROUPS.map(({ status, title }) => {
        const own = campaigns.filter((campaign) => campaign.status === status);
        // What comes next is read from the nearest day on.
        if (status === "planned") own.sort((a, b) => ((a.startsOn ?? "9999") < (b.startsOn ?? "9999") ? -1 : 1));
        return own.length > 0 && <Section key={status} title={title}><ul className="campaigns">{own.map((campaign) => <One key={campaign.id} campaign={campaign} />)}</ul></Section>;
      })}
      <Calendar />
    </>
  );
}

function One({ campaign }: { campaign: Campaign }) {
  const { body: { today, currency } } = usePage();
  const { id, name, channel, owner, status, budget, currency: own, steps, result: { leads, spend, costPerQualified } } = campaign;
  const left = (steps ?? []).filter((step) => !step.done).length;
  const results: [value: string, what: string][] = [];
  if (leads !== null) results.push([number(leads), leads === 1 ? "lead" : "leads"]);
  if (spend !== null) results.push([money(spend, currency), "spent"]);
  if (costPerQualified !== null) results.push([money(costPerQualified, currency), "per qualified lead"]);
  return (
    <li>
      <span className="tile small"><Icon name={signOf(channel)} size={16} /></span>
      <div className="campaign-name">
        <Link className="row-title" to={`?campaign=${id}`}>{name}</Link>
        <span className="muted under">{[channel, when(campaign), budget !== null && `Budget ${money(budget, own)}`, owner].filter(Boolean).join(" · ")}</span>
      </div>
      {status === "planned" ? (
        <div className="row-aside">{isDue(campaign, today) && <Tag tone="warn">Due to start</Tag>}{left > 0 && `${plural(left, "thing")} left on its list`}</div>
      ) : results.length === 0 ? <div className="row-aside">No numbers yet</div> : (
        <div className="results">{results.map(([value, what], i) => <Fragment key={what}>{i > 0 && <span className="hidden">, </span>}<p><strong>{value}</strong> {what}</p></Fragment>)}</div>
      )}
    </li>
  );
}

function Ended() {
  const { body: { campaigns, leftOut } } = usePage();
  const ended = campaigns.filter((campaign) => campaign.status === "ended");
  if (ended.length === 0) return null;
  return <Section title="Ended"><details className="more"><summary>Show {plural(ended.length, "campaign")} that ended</summary><ul className="campaigns narrow-list">{ended.map((campaign) => <One key={campaign.id} campaign={campaign} />)}</ul></details>{leftOut > 0 && <p className="muted">{number(leftOut)} older ones aren't shown.</p>}</Section>;
}

function Unplanned() {
  const { body: { unplanned, canEdit }, done } = usePage();
  if (unplanned.length === 0) return null;
  return (
    <Section title="Spending, not planned here" note="Your ad report shows these in its last four weeks. Add one to give it a goal and see what it brings in.">
      <Rows empty="" items={unplanned.map((one) => ({
        id: `${one.platform}|${one.label}|${one.currency}`, title: one.label, detail: `${words(one.platform)}, since ${day(one.firstDay)}`,
        aside: <>{money(one.spend, one.currency)} spent{canEdit && <Act name="Add" about={one.label} kind="plain" busy="Adding…" run={async () => { await call("adoptCampaign", { body: { label: one.label, platform: one.platform } }); await done("Added. Open it to set a goal and an owner."); }} />}</>,
      }))} />
    </Section>
  );
}

const FIRST = 5;
function Changes() {
  const { body: { changes, canEdit }, done } = usePage();
  const [all, setAll] = useState(false);
  const [removing, setRemoving] = useState<Body["changes"][number] | null>(null);
  if (changes.length === 0) return null;
  return (
    <Section title="What changed" note="The weekly review looks here when a number moves.">
      <Rows empty="" items={(all ? changes : changes.slice(0, FIRST)).map((item) => ({
        id: item.id, title: item.title, detail: [...new Set([kindName(item.kind), item.channel])].filter(Boolean).join(", "),
        aside: <>{day(item.happenedOn)}{canEdit && item.byHand && <Button kind="quiet" label={`Remove: ${item.title}`} onClick={() => setRemoving(item)}>Remove</Button>}</>,
      }))} />
      {changes.length > FIRST && <div><Button kind="quiet" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show ${changes.length - FIRST} more`}</Button></div>}
      {removing && (
        <Confirm title="Remove this from the log?" yes="Remove it" busyLabel="Removing…" danger onClose={() => setRemoving(null)} onYes={async () => { await call("removeChange", { params: { id: removing.id } }); await done("Removed."); }}>
          <p>{removing.title}</p>
          <p>The weekly review won't see it any more. Nothing else changes.</p>
        </Confirm>
      )}
    </Section>
  );
}
