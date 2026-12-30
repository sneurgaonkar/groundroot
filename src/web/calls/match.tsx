// "Which deal was this about?" Code never guesses between two, so a person picks.
import { useState } from "react";
import type { Returns } from "../../core/contract.ts";
import { ApiFailure, call } from "../api.ts";
import { Form } from "../form.tsx";
import { dayOf } from "../format.ts";
import { Dialog, Load } from "../parts.tsx";
import { useSignedIn } from "../session.tsx";
import { useLoad } from "../use.ts";
import { CompanyPick, type Company } from "./company.tsx";

export type CallItem = Returns<"calls">["calls"][number];

export function MatchDialog({ item, onSaved, onClose }: { item: CallItem; onSaved: () => Promise<unknown>; onClose: () => void }) {
  const { workspace, say } = useSignedIn();
  const [company, setCompany] = useState<Company | null | undefined>(item.company ?? (item.asks === "company" ? undefined : null));
  /** null for "none of these deals". */
  const [deal, setDeal] = useState<string | null | undefined>(item.deal?.id ?? (item.asks ? undefined : null));
  const choices = useLoad("callChoices", { params: { id: item.id }, query: { company: company?.id } });
  return (
    <Dialog title="Which deal was this about?" onClose={onClose}>
      <div className="wide stack">
        <p><strong>{item.title}</strong><br /><span className="muted">{dayOf(item.startedAt, workspace.timeZone)}</span></p>
        <Load from={choices} name="companies and deals" rows={3}>
          {({ companies, deals }) => {
            const shown = company && !choices.busy ? deals : [];
            const draw = (one: (typeof deals)[number]) => <label key={one.id} className="check"><input type="radio" name="deal" checked={deal === one.id} onChange={() => setDeal(one.id)} /><span>{one.name}<span className="muted"> · {one.stage}</span></span></label>;
            const others = shown.filter((one) => !one.fits);
            return (
              <Form submit="Save" busyLabel="Saving…" onCancel={onClose} onSubmit={async () => {
                if (company === undefined) throw new ApiFailure("no_company", "No company is picked yet.", "Pick the company, or say that it's none of them.");
                if (deal === undefined && deals.length > 0 && company) throw new ApiFailure("no_deal", "No deal is picked yet.", "Pick the deal, or say that it's none of these.");
                await call("matchCall", { params: { id: item.id }, body: { companyId: company?.id ?? null, dealId: company ? deal ?? null : null } });
                await onSaved();
                say("Saved. A later sync won't change it.");
                onClose();
              }}>
                <CompanyPick likely={companies} value={company} onChange={(next) => { setCompany(next); setDeal(undefined); }} />
                {company && (
                  <fieldset className="field">
                    <legend>Which deal?</legend>
                    {choices.busy && <p role="status" className="hint">Looking up the deals of {company.name}…</p>}
                    {!choices.busy && deals.length === 0 && <p className="hint">{company.name} has no deals here. The call is kept with the company.</p>}
                    {shown.filter((one) => one.fits).map(draw)}
                    {shown.length > 0 && <label className="check"><input type="radio" name="deal" checked={deal === null} onChange={() => setDeal(null)} />None of these deals</label>}
                    {others.length > 0 && <details className="more" open={others.some((one) => one.id === deal)}><summary>Deals that weren't open on that day ({others.length})</summary><div className="stack">{others.map(draw)}</div></details>}
                  </fieldset>
                )}
              </Form>
            );
          }}
        </Load>
      </div>
    </Dialog>
  );
}
