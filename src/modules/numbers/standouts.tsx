import type { ReactNode } from "react";
import { Link } from "react-router";
import { Icon } from "../../web/icons.tsx";
import { Section } from "../../web/parts.tsx";
import type { Body } from "./output.ts";

/** What is unusual, before anything else. Every sentence comes from src/metrics. Home leads with the same. */
export function Standouts({ of, days, to, more }: { of: Omit<Body["standouts"], "found"> & { found: (Omit<Body["standouts"]["found"][number], "id"> & { id: string })[] }; days?: string; to: (metric: string) => string | null; /** Where to read on. */ more?: ReactNode }) {
  const { found, say, held } = of;
  return (
    <Section title="What stands out" note={`${days ? `${days}, against` : "Against"} the usual level of the eight weeks before.`}>
      {found.length > 0 && (
        <ul className="standouts">
          {found.map(({ id, title, state, say: sentence, where }) => {
            const link = to(id);
            return (
              <li key={id} className={state}>
                <span className="tile small"><Icon name={state === "above" ? "up" : "down"} size={16} /></span>
                <p className="standout">{link ? <Link to={link}>{title}</Link> : <strong>{title}</strong>}: {sentence}</p>
                {where && <p className="muted">{where}</p>}
              </li>
            );
          })}
        </ul>
      )}
      {say && <p className={found.length > 0 ? "muted" : undefined}>{say}</p>}
      {held.length > 0 && <p className="muted">Not judged, because the data is late or not complete yet: {new Intl.ListFormat("en-US").format(held)}.</p>}
      {more}
    </Section>
  );
}
