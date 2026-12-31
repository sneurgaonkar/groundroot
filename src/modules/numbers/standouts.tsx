import { useId, type ReactNode } from "react";
import { Link } from "react-router";
import { Icon } from "../../web/icons.tsx";
import { Section } from "../../web/parts.tsx";
import type { Body } from "./output.ts";

type Found = Omit<Body["standouts"]["found"][number], "id"> & { id: string };
type Of = { of: Omit<Body["standouts"], "found"> & { found: Found[] }; to: (metric: string) => string | null };

/** What is unusual, before anything else. Every sentence comes from src/metrics. */
export function Standouts({ of, to }: Of) {
  return (
    <Section title="What stands out" note="Against the usual level of the eight weeks before.">
      <All of={of} to={to} />
    </Section>
  );
}

/** The same as the opening of a page: the first one in large letters, with a picture of its weeks beside it. */
export function Opening({ of, to, days, picture, more }: Of & { days: string; picture: ReactNode; /** Where to read on. */ more: ReactNode }) {
  const id = useId();
  return (
    <section className="headline" aria-labelledby={id}>
      <div className="headline-main">
        <div className="headline-head"><h2 id={id}>What stands out</h2><p className="muted">{days}</p></div>
        <All of={of} to={to} opens />
        {more}
      </div>
      {picture}
    </section>
  );
}

function All({ of: { found, say, held }, to, opens = false }: Of & { opens?: boolean }) {
  return (
    <>
      {found.length > 0 && (
        <ul className="standouts">
          {found.map(({ id, title, state, say: sentence, short, where }, i) => {
            const link = to(id);
            return (
              <li key={id} className={state}>
                <span className="tile small"><Icon name={state === "above" ? "up" : "down"} size={16} /></span>
                <p className="standout">{link ? <Link to={link}>{title}</Link> : <strong>{title}</strong>}: {opens && i === 0 ? short ?? sentence : sentence}</p>
                {where && <p className="muted">{where}</p>}
              </li>
            );
          })}
        </ul>
      )}
      {say && <p className={found.length > 0 ? "muted" : "standout"}>{say}</p>}
      {held.length > 0 && <p className="muted">Not judged, because the data is late or not complete yet: {new Intl.ListFormat("en-US").format(held)}.</p>}
    </>
  );
}
