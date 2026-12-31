// How many follow-ups wait, for Home and the page of briefs.
import { Link } from "react-router";
import type { Returns } from "../../core/contract.ts";
import { Icon } from "../../web/icons.tsx";
import { plural } from "../../web/format.ts";
import { useCanOpen } from "../../web/session.tsx";
import { useLoad } from "../../web/use.ts";

export const FOLLOWUPS = "/m/follow-ups";
export function countInWords({ mine, all }: Returns<"followupCount">): string | null {
  if (mine) return `${plural(mine, "customer waits", "customers wait")} to hear from you`;
  return all ? `${plural(all, "customer waits", "customers wait")} to hear from your team` : null;
}

/** One line above the briefs. Without anything to say it isn't there. */
export const FollowupsNote = () => (useCanOpen()("follow-ups") ? <Note /> : null);
function Note() {
  const { data, failure } = useLoad("followupCount");
  if (failure) return <p className="muted">We couldn't count the follow-ups just now. <Link to={FOLLOWUPS}>Open the list</Link></p>;
  const words = data && countInWords(data);
  return words && <p className="count-line"><Icon name="follow-ups" size={16} /><Link to={FOLLOWUPS}>{words}</Link></p>;
}
