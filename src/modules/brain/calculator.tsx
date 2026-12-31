// The price calculator. It only knows the approved prices, and src/metrics does the sums.
import { useState } from "react";
import { Link } from "react-router";
import { formatExact } from "../../metrics/format.ts";
import { comparePlans, kindsOf, readVolume, type Cost, type Plan } from "../../metrics/price.ts";
import { ApiFailure, call, checkFields } from "../../web/api.ts";
import { Field, Form } from "../../web/form.tsx";
import { number, plural } from "../../web/format.ts";
import { Icon } from "../../web/icons.tsx";
import { Empty, ErrorNote, LateNote, Rows, Section, Tag } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { useAction } from "../../web/use.ts";
import { calculator, type Calculator } from "./output.ts";
import { Internal } from "./shared.tsx";
import { nameOf } from "./words.ts";

type Offer = Calculator["plans"][number];
const factLink = (key: string) => `/m/brain?${new URLSearchParams({ fact: key })}`;

export function PriceCalculator({ body: first }: { body: Calculator }) {
  const { isOwner, workspace: { currency } } = useSignedIn();
  const [body, setBody] = useState(first);
  const [volumes, setVolumes] = useState<ReadonlyMap<string, number> | null>(null);
  const share = useAction();
  const { plans, leftOut, canEdit } = body;
  const kinds = kindsOf(plans.map(({ plan }) => plan));
  const isPrivate = !body.shared || plans.some((one) => one.internal);
  const result = volumes && comparePlans(plans, volumes);

  if (plans.length === 0) return (
    <>
      <Empty title="No plans to work with yet" action={canEdit && <Link className="button main" to="/m/brain?add=price">Add a price</Link>}>
        {canEdit ? "Add a price fact for each plan, and pick \"By use, with an allowance\" for how it is priced. Once it is approved, the plan is here." : "It works once an owner or editor approves a price for each plan."}
      </Empty>
      <LeftOut list={leftOut} canEdit={canEdit} />
    </>
  );
  return (
    <>
      <div className="columns even">
      <Section title="How much will they use?" note="For a usual month. The year counts twelve of them." aside={isPrivate ? <Internal /> : <Tag tone="good">May be shown to customers</Tag>}>
        <Form submit="Show the cost" busyLabel="Working it out…" onSubmit={async (read) => {
          const typed = kinds.map((kind, i) => [kind, `volume-${i}`, readVolume(read(`volume-${i}`))] as const);
          const wrong = typed.flatMap(([, field, found]) => ("problem" in found ? [[field, found.problem]] : []));
          if (wrong.length > 0) { setVolumes(null); throw checkFields(Object.fromEntries(wrong)); }
          const next = new Map(typed.map(([kind, , found]) => [kind, "value" in found ? found.value : 0]));
          if ([...next.values()].every((value) => value === 0)) { setVolumes(null); throw checkFields({ "volume-0": kinds.length > 1 ? "Enter how much of at least one kind of work." : "Enter a number above zero." }); }
          setVolumes(next);
        }}>
          {kinds.map((kind, i) => <Field key={kind} name={`volume-${i}`} label={`${kind}, each month`} inputMode="numeric" autoComplete="off" hint={i === 0 ? "A whole number, such as 1,200." : undefined} />)}
        </Form>
      </Section>
      <div>
        <div role="status">{result && <Best offer={result[0]!} currency={currency} />}</div>
        {!result && <div className="to-come"><Icon name="file" size={22} /><p>The plan that fits best shows here, with what it costs in a year and why.</p></div>}
      </div>
      </div>
      {result && (
        <Section title="Every plan" note="Before tax and discounts.">
          <div className="scroll" role="region" aria-label="Table of plans" tabIndex={0}>
            <table className="table">
              <thead><tr><th scope="col">Plan</th><th scope="col" className="num">Cost in a year</th><th scope="col">Extra use in a month</th><th scope="col">Cost of the work</th></tr></thead>
              <tbody>{result.map((one) => <PlanRow key={one.id} offer={one} currency={currency} canEdit={canEdit} />)}</tbody>
            </table>
          </div>
        </Section>
      )}
      {body.more && <LateNote title="Not every price is here.">There are more approved prices than this page can hold. Retire the ones you don't use.</LateNote>}
      <LeftOut list={leftOut} canEdit={canEdit} />
      {isOwner && (
        <Section title="Who may see it" note="Without this, the page says that it is for your team only. Groundroot itself never sends it to anyone.">
          <div className="row-aside">
            <button type="button" role="switch" className="switch" aria-checked={body.shared} aria-labelledby="calculator-shared" aria-disabled={share.busy || undefined} onClick={() => void share.run(async () => {
              await call("shareCalculator", { body: { on: !body.shared } });
              setBody({ ...body, shared: !body.shared });
              // Whatever changed in the meantime comes along. If it can't load, the switch itself is saved all the same.
              try { setBody(calculator.parse((await call("subPage", { params: { name: "brain", page: "price-calculator" } })).body)); } catch (error) { if (!(error instanceof ApiFailure)) throw error; }
            })}><span className="knob" aria-hidden="true" />{share.busy ? "Saving…" : body.shared ? "On" : "Off"}</button>
            <span id="calculator-shared">It may be shown to customers</span>
          </div>
          {share.failure && <ErrorNote failure={share.failure} />}
          {body.shared && plans.some((one) => one.internal) && <p className="muted">It still says that it is internal, because {plural(plans.filter((one) => one.internal).length, "plan")} here {plans.filter((one) => one.internal).length === 1 ? "is" : "are"} marked internal in the Brain.</p>}
        </Section>
      )}
    </>
  );
}

function Best({ offer: { plan, cost }, currency }: { offer: Offer & { cost: Cost }; currency: string }) {
  if (!cost.can) return <LateNote title="None of the plans fits.">The table says why for each.</LateNote>;
  return (
    <Section title={`${plan.plan} costs the least`}>
      <dl className="figures price-figures">
        <div><dt>In a year</dt><dd>{formatExact(cost.yearly, currency)}</dd></div>
        {cost.each.map(({ work, per, cents }) => <div key={work}><dt>{per === 1 ? `For one: ${work}` : `For ${number(per)}: ${work}`}</dt><dd>{formatExact(cents, currency)}</dd></div>)}
      </dl>
      <p className="muted">{reasonOf(plan, cost, currency)}</p>
    </Section>
  );
}

function reasonOf(plan: Plan, cost: Extract<Cost, { can: true }>, currency: string): string {
  const used = `This takes ${number(cost.unitsAMonth)} of the ${number(plan.units_included)} included each month (${plan.unit}).`;
  return cost.blocksAMonth === 0 ? used : `${used} The other ${number(cost.overAMonth)} are ${plural(cost.blocksAMonth, "block")} of ${number(plan.units_per_extra!)} at ${formatExact(plan.cents_extra!, currency)} each: ${formatExact(cost.extra, currency)} of the year's cost.`;
}

function PlanRow({ offer: { id, key, plan, internal, questioned, cost }, currency, canEdit }: { offer: Offer & { cost: Cost }; currency: string; canEdit: boolean }) {
  const why = cost.can ? null : cost.why === "no_weight" ? `It doesn't say how much one "${cost.work}" takes.` : cost.why === "over_allowance" ? `Includes ${number(plan.units_included)} a month (${plan.unit}), and this takes ${number(cost.unitsAMonth)}. It sells no extra use.` : "That is more than we can work out.";
  return (
    <tr key={id}>
      <th scope="row" className="wrap">{canEdit ? <Link to={factLink(key)}>{plan.plan}</Link> : plan.plan}{internal && <> <Tag tone="warn">Internal</Tag></>}{questioned && <> <Tag tone="warn">In question</Tag></>}</th>
      {cost.can ? <>
        <td className="num">{formatExact(cost.yearly, currency)}</td>
        <td>{cost.blocksAMonth === 0 ? "None" : `${number(cost.overAMonth)} over, ${plural(cost.blocksAMonth, "block")}`}</td>
        <td>{cost.each.map(({ work, per, cents }) => `${formatExact(cents, currency)} for ${number(per)} (${work})`).join(", ")}</td>
      </> : <><td className="num">Can't say</td><td colSpan={2} className="wrap">{why}</td></>}
    </tr>
  );
}

function LeftOut({ list, canEdit }: { list: Calculator["leftOut"]; canEdit: boolean }) {
  return list.length > 0 && (
    <Section title="Prices that aren't in here" note="They are approved and in use everywhere else. The calculator can only follow a price by use, with what it includes and what extra use costs.">
      <Rows empty="" items={list.map(({ id, key, statement }) => ({ id, title: canEdit ? <Link to={factLink(key)}>{nameOf(key)}</Link> : nameOf(key), detail: <>{statement}{canEdit && " To add it, edit the fact and pick \"By use, with an allowance\"."}</> }))} />
    </Section>
  );
}
