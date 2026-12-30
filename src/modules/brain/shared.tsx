import { createContext, use, useState, type ReactNode } from "react";
import type { FactValue } from "../../brain/values.ts";
import { Button, ErrorNote } from "../../web/parts.tsx";
import { useAction } from "../../web/use.ts";
import type { Body } from "./output.ts";
import { detailsOf } from "./words.ts";

/** What every part of the page shares: the newest answer, and how to say that something was done. */
export type Brain = { body: Body; done: (message: string) => Promise<void>; reread: () => Promise<Body | null> };
export const BrainContext = createContext<Brain | null>(null);
export function useBrain(): Brain {
  const brain = use(BrainContext);
  if (!brain) throw new Error("useBrain needs the Brain page above it");
  return brain;
}

export function Details({ of, value }: { of: string; value: FactValue | null }) {
  const list = detailsOf(of, value);
  return list.length > 0 && <dl className="details">{list.map((item) => <div key={item.label}><dt>{item.label}</dt><dd>{item.text}</dd></div>)}</dl>;
}

/** Buttons that act at once. A refusal shows below them. */
export function Acts({ acts, children }: { acts: { name: string; about: string; busy: string; main?: boolean; run: () => Promise<unknown> }[]; children?: ReactNode }) {
  const { busy, failure, run } = useAction();
  const [which, setWhich] = useState(0);
  return (
    <>
      <div className="actions">
        {acts.map((act, i) => (
          <Button key={act.name} kind={act.main ? "main" : "plain"} label={`${act.name}: ${act.about}`} busy={busy && which === i} busyLabel={act.busy} onClick={() => { setWhich(i); void run(act.run); }}>{act.name}</Button>
        ))}
        {children}
      </div>
      {failure && <ErrorNote failure={failure} />}
    </>
  );
}
