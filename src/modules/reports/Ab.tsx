// An A/B test: two results are typed in, or come from two emails, and one
// verdict comes out. The math is in src/metrics/ab.ts. Nothing is saved.
import { useEffect, useRef, useState } from "react";
import { AB_KINDS, abInWords, abTest, DIFFERENCES, MOST_PEOPLE, shareOf, wrongWith, type AbKind, type AbResult, type Side } from "../../metrics/ab.ts";
import { checkFields } from "../../web/api.ts";
import { Field, Form, SelectField } from "../../web/form.tsx";
import { day, number } from "../../web/format.ts";
import { Section } from "../../web/parts.tsx";
import type { Body } from "./output.ts";

type Emails = Extract<Body, { page: "ab" }>["emails"];
type Name = "a" | "b";
const NAMES: readonly Name[] = ["a", "b"];
type Shown = { kind: AbKind; sides: Record<Name, Side>; result: AbResult; difference: number; did: string };

const percent = (share: number) => `${number(share * 100)}%`;
const example = (difference: number) => `${percent(difference)} better, such as ${shareOf(0.05)} to ${shareOf(0.05 * (1 + difference))}`;
/** "1,200" is a number as people type it. Anything that isn't a whole number is NaN, and gets its reason below. */
const readNumber = (text: string) => (/^\d{1,3}(,\d{3})+$|^\d+$/.test(text.trim()) ? Number(text.trim().replaceAll(",", "")) : NaN);

export function AbPage({ emails }: { emails: Emails }) {
  const [kind, setKind] = useState<AbKind>("email");
  const [picked, setPicked] = useState<Record<Name, string>>({ a: "", b: "" });
  const [shown, setShown] = useState<Shown | null>(null);
  const { base, did } = AB_KINDS[kind];
  const from = (name: Name) => (kind === "email" ? emails.find((one) => one.id === picked[name]) : undefined);
  const didOf = NAMES.some((name) => from(name)?.what === "replies") ? "Replies" : did;

  const compare = async (read: (name: string) => string) => {
    const wrong: Record<string, string> = {}, sides = {} as Record<Name, Side>;
    for (const name of NAMES) {
      const side = { base: readNumber(read(`${name}-base`)), did: readNumber(read(`${name}-did`)) }, what = wrongWith(side);
      sides[name] = side;
      if (what === "base") wrong[`${name}-base`] = `Type a whole number from 1 to ${number(MOST_PEOPLE)}.`;
      // Both can be wrong at once, and then both say so.
      if (!Number.isInteger(side.did)) wrong[`${name}-did`] = "Type a whole number. 0 is fine.";
      else if (what === "did") wrong[`${name}-did`] = `This can't be more than ${base.toLowerCase()}. Count each person once.`;
    }
    if (from("a")?.what !== undefined && from("b")?.what !== undefined && from("a")!.what !== from("b")!.what) wrong["b-did"] = "One of these emails has clicks and the other one has replies. Compare the same thing in both.";
    if (Object.keys(wrong).length > 0) { setShown(null); throw checkFields(wrong); }
    const difference = Number(read("difference"));
    setShown({ kind, sides, difference, did: didOf, result: abTest(sides.a, sides.b, difference) });
  };

  return (
    <>
      <Section title="Two results" note="Show two versions to two groups of people, picked by chance, at the same time. Change one thing only. Then type in what happened.">
        {/* What is typed after the verdict makes it an old one, so it goes. */}
        <div onChange={() => setShown(null)}>
          <Form submit="Compare" busyLabel="Comparing…" onSubmit={compare}>
            <div className="stack">
              <SelectField label="What did you test?" name="kind" value={kind} onChange={(value) => { setKind(value as AbKind); setPicked({ a: "", b: "" }); }} options={Object.entries(AB_KINDS).map(([value, { title }]) => ({ value, label: title }))} />
              <SelectField label="Which difference would matter to you?" name="difference" value="0.3" hint="Smaller ones need many more people." options={DIFFERENCES.map((value) => ({ value: String(value), label: example(value) }))} />
              {NAMES.map((name) => {
                const email = from(name), letter = name.toUpperCase();
                return (
                  <fieldset key={name} className="version">
                    <legend>Version {letter}</legend>
                    {kind === "email" && emails.length > 0 && <SelectField label={`Take ${letter} from an email`} name={`${name}-email`} value={picked[name]} onChange={(id) => setPicked((old) => ({ ...old, [name]: id }))} options={[{ value: "", label: "Type it in" }, ...emails.map((one) => ({ value: one.id, label: `${one.name}, ${day(one.day)}` }))]} />}
                    <div className="two" key={email?.id ?? kind}>
                      <Field label={`${base}, ${letter}`} name={`${name}-base`} inputMode="numeric" autoComplete="off" defaultValue={email && number(email.delivered)} />
                      <Field label={`${didOf}, ${letter}`} name={`${name}-did`} inputMode="numeric" autoComplete="off" defaultValue={email && number(email.did)} />
                    </div>
                  </fieldset>
                );
              })}
            </div>
          </Form>
        </div>
      </Section>
      {shown && <Verdict shown={shown} />}
      <Section title="How to test well">
        <ul className="notes">
          <li>Decide before you start when you will look, and look once. Whoever looks every day and stops at the first winner finds one by luck far more often.</li>
          <li>Count each person once. Ten clicks of one person are one.</li>
          <li>Use something you want more of, such as clicks, replies or leads. The version with the higher share wins.</li>
          <li>Two emails from different days differ in more than their words, so take the verdict with care.</li>
        </ul>
      </Section>
    </>
  );
}

function Verdict({ shown: { kind, sides, result, difference, did } }: { shown: Shown }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, [result]);
  const { title, why } = abInWords(kind, result, difference);
  return (
    <section className="section" aria-labelledby="verdict">
      <div className="section-head"><div><h2 id="verdict" ref={heading} tabIndex={-1}>Verdict</h2></div></div>
      <div className="section-body stack">
        <p className="report-main">{title}.</p>
        <p>{why}</p>
        <div className="scroll" tabIndex={0} role="group" aria-label="The two results">
          <table className="table report-table">
            <thead><tr><th scope="col">Version</th><th scope="col" className="num">{AB_KINDS[kind].base}</th><th scope="col" className="num">{did}</th><th scope="col" className="num">Share</th></tr></thead>
            <tbody>{NAMES.map((name, i) => <tr key={name} className={result.verdict === name ? "sum" : undefined}><th scope="row">{name.toUpperCase()}</th><td className="num">{number(sides[name].base)}</td><td className="num">{number(sides[name].did)}</td><td className="num">{shareOf(result.rates[i]!)}</td></tr>)}</tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
