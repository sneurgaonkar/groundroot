import type { ScreenProps } from "../../core/module.ts";
import { Activity } from "./activity.tsx";
import { AtRisk } from "./at-risk.tsx";
import { FollowupList } from "./list.tsx";
import type { Body } from "./output.ts";
import { Setup } from "./setup.tsx";

export default function Screen({ page, body }: ScreenProps<Body>) {
  if (page === "activity") return <Activity own={body.own} team={body.team} />;
  if (page === "at-risk") return <AtRisk came={body.atRisk} />;
  return page === "setup" ? <Setup came={body.setup} /> : <FollowupList came={body.list} />;
}
