// Where you are in something with a few steps, such as connecting a tool.
import { createContext, use, type ReactNode } from "react";

/** Each step in one or two words. `at` counts from 0. */
export function Trail({ steps, at }: { steps: readonly string[]; at: number }) {
  if (steps.length < 2) return null;
  return (
    <ol className="trail" aria-label={`Step ${at + 1} of ${steps.length}`}>
      {steps.map((step, i) => <li key={step} className={i < at ? "done" : undefined} aria-current={i === at ? "step" : undefined}>{step}{i < at && <span className="hidden"> (done)</span>}</li>)}
    </ol>
  );
}

const Steps = createContext<{ steps: readonly string[]; at: number } | null>(null);
/** Says for everything inside which steps there are. The part that draws a step shows them. */
export const OnTrail = ({ steps, at, children }: { steps: readonly string[]; at: number; children: ReactNode }) => <Steps value={{ steps, at }}>{children}</Steps>;
export function TrailHere({ at }: { at?: number }) {
  const trail = use(Steps);
  return trail && <Trail steps={trail.steps} at={at ?? trail.at} />;
}
