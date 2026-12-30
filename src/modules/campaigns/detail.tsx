// One campaign: its plan, what it brought in, its tagged links and its launch list.
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { PLACES, type Place } from "../../campaigns/links.ts";
import { Act } from "../../web/act.tsx";
import { call } from "../../web/api.ts";
import { Field, Form, SelectField } from "../../web/form.tsx";
import { day, number } from "../../web/format.ts";
import { Button, Confirm, ErrorNote, Section, Tag } from "../../web/parts.tsx";
import { useAction } from "../../web/use.ts";
import { type Move, MoveForm, PlanForm } from "./forms.tsx";
import { Copy, Notes, usePage } from "./shared.tsx";
import { type Campaign, isDue, money, STATUS, when } from "./words.ts";

const NEXT: Record<Campaign["status"], { to: Move; label: string }[]> = {
  planned: [{ to: "running", label: "Start" }],
  running: [{ to: "paused", label: "Pause" }, { to: "ended", label: "End" }],
  paused: [{ to: "running", label: "Start again" }, { to: "ended", label: "End" }],
  ended: [{ to: "running", label: "Start again" }],
};

export function Detail({ campaign }: { campaign: Campaign }) {
  const { body: { canEdit, today }, done } = usePage();
  const navigate = useNavigate();
  const heading = useRef<HTMLHeadingElement>(null);
  const [open, setOpen] = useState<Move | "edit" | "delete" | null>(null);
  useEffect(() => { heading.current?.focus(); window.scrollTo(0, 0); }, [campaign.id]);
  const close = () => setOpen(null);
  const [tone, status] = STATUS[campaign.status];
  return (
    <div className="stack detail">
      <p><Link to="/m/campaigns">Back to all campaigns</Link></p>
      <h2 ref={heading} tabIndex={-1}>{campaign.name}</h2>
      <p className="tags"><Tag tone={tone}>{status}</Tag><span className="muted">{when(campaign)}</span></p>
      {isDue(campaign, today) && <p>It was due to start on {day(campaign.startsOn!)}. {canEdit ? "If it did, press Start, so that your weekly review knows." : ""}</p>}
      {canEdit && (
        <div className="actions">
          {NEXT[campaign.status].map(({ to, label }, i) => <Button key={to} kind={i === 0 && campaign.status !== "ended" ? "main" : "plain"} onClick={() => setOpen(to)}>{label}</Button>)}
          <Button onClick={() => setOpen("edit")}>Edit</Button>
          <Button kind="quiet" onClick={() => setOpen("delete")}>Delete</Button>
        </div>
      )}
      <Results campaign={campaign} />
      <Section title="Tagged links" note="Use these in ads, emails and posts, so each lead is counted for this campaign.">
        <Links campaign={campaign} />
      </Section>
      <Section title="Launch list" note={campaign.steps && campaign.steps.length > 0 ? `${campaign.steps.filter((step) => step.done).length} of ${campaign.steps.length} done.` : undefined}>
        <Steps campaign={campaign} />
      </Section>
      <Section title="The plan">
        <dl className="facts">
          <div><dt>Goal</dt><dd>{campaign.goal ?? "Not set"}</dd></div>
          <div><dt>Audience</dt><dd>{campaign.audience ?? "Not set"}</dd></div>
          <div><dt>Channel</dt><dd>{campaign.channel}</dd></div>
          <div><dt>Budget</dt><dd>{campaign.budget === null ? "Not set" : money(campaign.budget, campaign.currency)}</dd></div>
          <div><dt>Leads planned</dt><dd>{campaign.plannedLeads === null ? "Not set" : number(campaign.plannedLeads)}</dd></div>
          <div><dt>Owner</dt><dd>{campaign.owner ?? "Nobody yet"}</dd></div>
          <div><dt>Link tag</dt><dd>{campaign.linkTag ? <code>{campaign.linkTag}</code> : "Not set"}</dd></div>
          {campaign.matchRules.length > 0 && <div><dt>Other names</dt><dd>{campaign.matchRules.join(", ")}</dd></div>}
        </dl>
      </Section>
      {open === "edit" && <PlanForm campaign={campaign} onClose={close} />}
      {open === "delete" && (
        <Confirm title="Delete this campaign?" yes="Delete it" busyLabel="Deleting…" danger onClose={close} onYes={async () => {
          await call("deleteCampaign", { params: { id: campaign.id } });
          await navigate("/m/campaigns");
          await done("The campaign is deleted.");
        }}>
          <p>Its plan, launch list and saved links go. Links you already shared keep working, and leads, spend and the log of changes stay.</p>
        </Confirm>
      )}
      {open !== null && open !== "edit" && open !== "delete" && <MoveForm campaign={campaign} to={open} onClose={close} />}
    </div>
  );
}

function Results({ campaign: { id, status, budget, currency: own, result: { leads, qualified, spend, costPerQualified, notes } } }: { campaign: Campaign }) {
  const { body: { currency } } = usePage();
  const nothing = leads === null && spend === null;
  const early = status === "planned" && !leads && !spend;
  const share = spend !== null && budget && own === currency ? Math.round((spend / budget) * 100) : null;
  return (
    <Section title="What it brought in" note={early ? undefined : "All leads and ad spend with its tag so far, up to two years back."}>
      {early ? <p className="muted">Numbers show here once it runs.</p> : (
        <>
          {!nothing && (
            <dl className="figures">
              {leads !== null && <div><dt>Leads</dt><dd>{number(leads)}</dd></div>}
              {qualified !== null && <div><dt>Qualified leads</dt><dd>{number(qualified)}</dd></div>}
              {spend !== null && <div><dt>Ad spend{share !== null ? `, ${share}% of the budget` : ""}</dt><dd>{money(spend, currency)}</dd></div>}
              {costPerQualified !== null && <div><dt>Cost per qualified lead</dt><dd>{money(costPerQualified, currency)}</dd></div>}
            </dl>
          )}
          <Notes notes={notes} />
        </>
      )}
      <p><Link to={`/m/campaigns?campaign=${id}&view=report`}>Open the full report</Link>, from the ad to the deal.</p>
    </Section>
  );
}

function Links({ campaign }: { campaign: Campaign }) {
  const { body: { canEdit }, done } = usePage();
  return (
    <>
      {campaign.links.length === 0 && <p className="muted">No links yet.</p>}
      {campaign.links.length > 0 && (
        <ul className="links">
          {campaign.links.map(({ id, label, url }) => (
            <li key={id}>
              <strong>{label}</strong>
              <code>{url}</code>
              <div className="actions">
                <Copy text={url} about={`${label}, ${url}`} />
                {canEdit && <Act name="Remove" about={`${label}, ${url}`} busy="Removing…" run={async () => { await call("removeLink", { params: { id: campaign.id, link: id } }); await done("The link is removed here. It still works where you used it."); }} />}
              </div>
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <Form submit="Make a tagged link" busyLabel="Making it…" onSubmit={async (read, form) => {
          await call("addLink", { params: { id: campaign.id }, body: { address: read("address"), place: read("place") as Place } });
          form.reset();
          await done("Your link is ready to copy.");
        }}>
          <Field name="address" label="Page people should land on" inputMode="url" autoCapitalize="none" autoComplete="off" spellCheck={false} placeholder="https://" />
          <SelectField name="place" label="Where you'll use the link" value={PLACE_OF[campaign.channel] ?? "email"} options={Object.entries(PLACES).map(([value, { label }]) => ({ value, label }))} />
        </Form>
      )}
    </>
  );
}
/** The most likely place for a campaign of this channel. */
const PLACE_OF: Record<string, Place> = { LinkedIn: "linkedin_ad", "Google Ads": "google_ad", "Other ads": "facebook_ad", "Organic social": "linkedin_post", Email: "email", Referral: "partner", Events: "event" };

function Steps({ campaign: { id, steps } }: { campaign: Campaign }) {
  const { body: { canEdit }, done, reread } = usePage();
  const { busy, failure, run } = useAction();
  const list = steps ?? [];
  if (!canEdit) return list.length === 0 ? <p className="muted">There is no launch list.</p> : <ul className="launch-list">{list.map((step) => <li key={step.id}>{step.done ? "Done: " : "To do: "}{step.text}</li>)}</ul>;
  return (
    <>
      {list.length === 0 && <p className="muted">What has to be right before people see it?</p>}
      {list.length > 0 && (
        <ul className="launch-list">
          {list.map((step) => (
            <li key={step.id}>
              <label className="check"><input type="checkbox" checked={step.done} aria-disabled={busy || undefined} onChange={() => void run(async () => { await call("tickStep", { params: { id, step: step.id }, body: { done: !step.done } }); await reread(); })} />{step.text}</label>
              <Act name="Remove" about={step.text} busy="Removing…" run={async () => { await call("removeStep", { params: { id, step: step.id } }); await done("Removed from the list."); }} />
            </li>
          ))}
        </ul>
      )}
      {failure && <ErrorNote failure={failure} />}
      {list.length === 0 && <div><Act name="Use our starting list" about="six things most launches need" kind="plain" busy="Adding…" run={async () => { await call("addStep", { params: { id }, body: { text: null } }); await done("The list is ready."); }} /></div>}
      <Form submit="Add to the list" busyLabel="Adding…" onSubmit={async (read, form) => { await call("addStep", { params: { id }, body: { text: read("text") } }); form.reset(); await done("Added to the list."); }}>
        <Field name="text" label="Something else to do" autoComplete="off" />
      </Form>
    </>
  );
}
