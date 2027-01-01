// A target next to its number: what there is so far, the goal, and how much of
// the time has passed. The words and the numbers come from src/metrics.
import { Link } from "react-router";
import type { z } from "zod";
import type { targetView } from "../core/api/targets.ts";
import { List } from "./behind.tsx";
import { Tag } from "./parts.tsx";
import { useSignedIn } from "./session.tsx";

export type Target = z.output<typeof targetView>;

/** Whether this person can open the Brain. Not for a page without a sign-in. */
export function useOpensBrain(): boolean {
  const { modules, person } = useSignedIn();
  return modules.some((module) => module.name === "brain" && module.enabled && module.roles.includes(person.role));
}

/** `brain` adds the way to the approved fact. */
export const GoalText = ({ of: { title, label, say, factKey }, brain }: { of: Target; brain: boolean }) => (
  <p className="goal">{label}: {say}{brain && <> <Link className="no-print" to={`/m/brain?fact=${encodeURIComponent(factKey)}`} aria-label={`See the target for ${title}`}>See the target</Link></>}</p>
);

/** The same as a picture: filled as far as the goal is reached, with a line where the time stands. */
const GoalBar = ({ of: { share, passed } }: { of: Target }) => (
  <svg className="goal-bar" aria-hidden="true">
    <rect className="track" y="4" width="100%" height="6" rx="1" />
    {share !== null && <rect className="whole" y="4" width={`${Math.min(1, share) * 100}%`} height="6" rx="1" />}
    <line className="time" x1={`${passed * 100}%`} x2={`${passed * 100}%`} y1="0" y2="14" />
  </svg>
);

export function Targets({ of, brain }: { of: readonly Target[]; brain: boolean }) {
  const notes = [...new Set(of.flatMap((one) => one.notes.map((note) => `${one.title}: ${note}`)))];
  return (
    <div className="goals">
      <ul>{of.map((one) => <li key={one.id}><strong>{one.title}</strong>{one.sample && <> <Tag>Sample</Tag></>}<GoalBar of={one} /><GoalText of={one} brain={brain} /></li>)}</ul>
      <p className="muted">The line on {of.length === 1 ? "the" : "each"} bar shows how much of the time has passed.</p>
      <List notes={notes} />
    </div>
  );
}
