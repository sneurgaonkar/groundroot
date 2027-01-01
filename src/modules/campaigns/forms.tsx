// The forms that change something: a campaign's plan, a step of its life, and a change noted by hand.
import { useState } from "react";
import { CAMPAIGN_CHANNELS, CHANGE_KINDS } from "../../core/api/campaigns.ts";
import { tagOf } from "../../campaigns/links.ts";
import { ApiFailure, call, checkFields } from "../../web/api.ts";
import { CheckField, Field, Form, SelectField, TextAreaField } from "../../web/form.tsx";
import { words } from "../../web/format.ts";
import { Dialog } from "../../web/parts.tsx";
import { usePage } from "./shared.tsx";
import { type Campaign, isDue, readMoney, writeMoney } from "./words.ts";

const CHANNELS = CAMPAIGN_CHANNELS.map((value) => ({ value, label: value === "Events" ? "Events and webinars" : value }));
type Channel = (typeof CAMPAIGN_CHANNELS)[number];

export function PlanForm({ campaign, onClose, onAdded }: { campaign?: Campaign; onClose: () => void; onAdded?: (id: string) => void }) {
  const { body, done, reread } = usePage();
  const [name, setName] = useState(campaign?.name ?? "");
  const currency = campaign?.currency ?? body.currency;
  const locked = (campaign?.links.length ?? 0) > 0;
  return (
    <Dialog title={campaign ? "Edit the campaign" : "Add a campaign"} onClose={onClose}>
      <Form
        submit={campaign ? "Save" : "Add the campaign"} busyLabel="Saving…" onCancel={onClose}
        onSubmit={async (read) => {
          const budget = readMoney(read("budget"), currency);
          if (Number.isNaN(budget)) throw checkFields({ budget: "Enter an amount, such as 5000." });
          const typed = read("plannedLeads").replaceAll(/[\s,]/g, ""), plannedLeads = typed === "" ? null : /^\d{1,9}$/.test(typed) ? Number(typed) : NaN;
          if (Number.isNaN(plannedLeads)) throw checkFields({ plannedLeads: "Enter a whole number, such as 40." });
          const plan = {
            plannedLeads, matchRules: read("matchRules").split("\n").map((one) => one.trim()).filter(Boolean),
            // A form that is gone from the CRM stays picked until the CRM brings it back, so nothing is dropped unseen.
            formIds: [...body.forms.filter(({ id }) => read(`form_${id}`) === "yes").map(({ id }) => id), ...(campaign?.formIds ?? []).filter((id) => !body.forms.some((one) => one.id === id))],
            name: read("name"), goal: read("goal"), audience: read("audience"), channel: read("channel") as Channel,
            startsOn: read("startsOn") || null, endsOn: read("endsOn") || null, budget, linkTag: locked ? campaign!.linkTag! : read("linkTag"), ownerId: read("ownerId") || null,
          };
          if (!campaign) {
            const { id } = await call("addCampaign", { body: plan });
            onClose();
            onAdded?.(id);
            return done("The campaign is planned. Tag its links and go through the launch list next.");
          }
          try {
            await call("editCampaign", { params: { id: campaign.id }, body: { ...plan, seen: campaign.version } });
          } catch (error) {
            // The newest version comes in behind the form, so that saving again replaces it knowingly.
            if (error instanceof ApiFailure && error.code === "campaign_changed") await reread();
            throw error;
          }
          onClose();
          await done("Saved.");
        }}
      >
        <Field name="name" label="Name" value={name} onChange={(event) => setName(event.target.value)} autoComplete="off" />
        <SelectField name="channel" label="Channel" value={campaign?.channel ?? "LinkedIn"} options={CHANNELS} />
        <Field name="goal" label="Goal" defaultValue={campaign?.goal ?? ""} autoComplete="off" hint="Such as: 40 demo requests from clinic managers." />
        <Field name="audience" label="Audience" defaultValue={campaign?.audience ?? ""} autoComplete="off" hint="Who it is for." />
        <div className="two">
          <Field name="startsOn" type="date" label="First day" defaultValue={campaign?.startsOn ?? ""} />
          <Field name="endsOn" type="date" label="Last day" defaultValue={campaign?.endsOn ?? ""} hint="Leave empty if it has none." />
        </div>
        <div className="two">
          <Field name="budget" label={`Budget in ${currency}`} inputMode="decimal" defaultValue={writeMoney(campaign?.budget ?? null, currency)} autoComplete="off" />
          <Field name="plannedLeads" label="Leads you plan" inputMode="numeric" defaultValue={campaign?.plannedLeads ?? ""} autoComplete="off" hint="With the budget, it gives the cost per lead to aim for." />
        </div>
        <SelectField name="ownerId" label="Owner" value={campaign?.ownerId ?? ""} options={[{ value: "", label: "Nobody yet" }, ...body.people.map(({ id, name: person }) => ({ value: id, label: person }))]} />
        {locked ? (
          <p className="fixed"><strong>Link tag: {campaign!.linkTag}</strong><span>It can't change while the campaign has saved links, or people who use them would no longer be counted here.</span></p>
        ) : (
          <Field name="linkTag" label="Link tag" defaultValue={campaign?.linkTag ?? ""} placeholder={tagOf(name)} autoComplete="off" autoCapitalize="none" spellCheck={false} hint="Counts leads and spend for this campaign. If your ad tool already has it, use the same name there and here. Leave empty to make one from the name." />
        )}
        <details className="more">
          <summary>Its names and forms in your tools</summary>
          <TextAreaField name="matchRules" label="What else your tools call it" rows={3} defaultValue={(campaign?.matchRules ?? []).join("\n")} hint="If an ad tool or your CRM calls this campaign something else, put each one on its own line. Spaces, dashes and capitals make no difference." />
          {body.forms.length > 0 && (
            <fieldset className="field">
              <legend>Forms on its pages</legend>
              {body.forms.map((form) => <CheckField key={form.id} name={`form_${form.id}`} label={form.name} checked={campaign?.formIds.includes(form.id) ?? false} />)}
            </fieldset>
          )}
        </details>
      </Form>
    </Dialog>
  );
}

const MOVES = {
  running: { title: "Start the campaign", again: "Start the campaign again", submit: "Start", busy: "Starting…", said: "It's running." },
  paused: { title: "Pause the campaign", again: "Pause the campaign", submit: "Pause", busy: "Pausing…", said: "It's paused." },
  ended: { title: "End the campaign", again: "End the campaign", submit: "End", busy: "Ending…", said: "It has ended." },
} as const;
export type Move = keyof typeof MOVES;

export function MoveForm({ campaign, to, onClose }: { campaign: Campaign; to: Move; onClose: () => void }) {
  const { body: { today }, done } = usePage();
  const move = MOVES[to];
  return (
    <Dialog title={campaign.status === "planned" ? move.title : move.again} onClose={onClose}>
      <Form submit={move.submit} busyLabel={move.busy} onCancel={onClose} onSubmit={async (read) => {
        await call("moveCampaign", { params: { id: campaign.id }, body: { to, on: read("on") } });
        onClose();
        await done(`${move.said} The day is noted for your weekly review.`);
      }}>
        <p>This keeps your plan and the weekly review right. It changes nothing in your ad tool, so do it there too.</p>
        <Field name="on" type="date" label="The day it happened" max={today} defaultValue={to === "running" && isDue(campaign, today) ? campaign.startsOn! : today} />
      </Form>
    </Dialog>
  );
}

const KINDS: Record<(typeof CHANGE_KINDS)[number], string> = { website: "Website", price: "Price", product: "Product", sales: "Sales team or process", email: "Email", event: "Event", campaign: "Campaign", press: "Press or news", other: "Something else" };
export const kindName = (kind: string): string => KINDS[kind as keyof typeof KINDS] ?? words(kind);

export function ChangeForm({ onClose }: { onClose: () => void }) {
  const { body: { today }, done } = usePage();
  return (
    <Dialog title="Note a change" onClose={onClose}>
      <Form submit="Save" busyLabel="Saving…" onCancel={onClose} onSubmit={async (read) => {
        await call("logChange", { body: { kind: read("kind") as (typeof CHANGE_KINDS)[number], title: read("title"), happenedOn: read("happenedOn"), channel: (read("channel") || null) as Channel | null } });
        onClose();
        await done("Noted. Your weekly review sees it.");
      }}>
        <p>When numbers move, the weekly review looks here for what else happened that week.</p>
        <Field name="title" label="What changed" autoComplete="off" hint="Such as: new price page went live. No customer names." />
        <SelectField name="kind" label="Kind" value="website" options={CHANGE_KINDS.map((value) => ({ value, label: KINDS[value] }))} />
        <Field name="happenedOn" type="date" label="Day" max={today} defaultValue={today} />
        <SelectField name="channel" label="Channel it touches" value="" options={[{ value: "", label: "None, or all of them" }, ...CHANNELS]} />
      </Form>
    </Dialog>
  );
}
