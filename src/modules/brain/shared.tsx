import { createContext, use, useState, type ReactNode } from "react";
import type { FactValue } from "../../brain/values.ts";
import { Button, ErrorNote, Tag } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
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
  const { currency } = useSignedIn().workspace;
  const list = detailsOf(of, value, currency);
  return list.length > 0 && <dl className="details">{list.map((item) => <div key={item.label}><dt>{item.label}</dt><dd>{item.text}</dd></div>)}</dl>;
}

export const Internal = () => <Tag tone="warn">Internal: for your team only</Tag>;

/** The words someone can say or paste to a buyer. Only this ever gets a copy button, never a note. */
export function SayLine({ line, about }: { line: string; about: string }) {
  const [said, setSaid] = useState("");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(line);
      setSaid("Copied");
    } catch {
      setSaid("Your browser didn't allow copying. Select the line and copy it."); // Some browsers ask first, and people may say no.
    }
  };
  return (
    <div className="say-line">
      <p className="muted">Say</p>
      <blockquote>{line}</blockquote>
      <div className="actions"><Button kind="quiet" label={`Copy the line to say: ${about}`} onClick={() => void copy()}>Copy</Button><span role="status">{said}</span></div>
    </div>
  );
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
